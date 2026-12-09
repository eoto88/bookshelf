import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
  verify,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errorBody } from './errors.ts';

/**
 * OpenID Connect sign-in (tested with Authelia), done by the API itself: the browser never sees
 * a token. The API is a confidential client using the authorization code flow with PKCE:
 *
 *   GET  /api/auth/login?returnTo=/path  → redirects to the provider
 *   GET  /api/auth/callback              → checks the answer, opens a session, back to returnTo
 *   GET  /api/auth/me                    → the signed-in user (401 if none)
 *   POST /api/auth/logout                → closes the session; { redirectTo } says where to go next
 *
 * The session is an AES-256-GCM encrypted, HttpOnly, SameSite=Lax cookie: nothing is stored on
 * the server, so a restart doesn't sign anyone out. Clients that can't follow a browser sign-in
 * (the MCP server) send `Authorization: Bearer <API_TOKEN>` instead.
 */

export interface AuthConfig {
  /** Provider address, as in its discovery document (e.g. https://auth.example.com). */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Address of the app as the browser sees it; the redirect URI is `${publicUrl}/api/auth/callback`. */
  publicUrl: string;
  scopes: string;
  /** When not empty, only members of one of these groups may sign in. */
  allowedGroups: string[];
  /** Encrypts the session cookies (32 characters or more). */
  sessionSecret: string;
  sessionMaxAgeMs: number;
  /** Bearer token accepted on every API route, for the MCP server. */
  apiToken?: string;
  /** Where to send the browser after signing out (e.g. the provider's logout page). */
  logoutUrl?: string;
}

export interface User {
  sub: string;
  name: string;
  email?: string;
  groups: string[];
}

/** Why a sign-in failed, passed to the app as `/?authError=<code>` so it can explain in its language. */
export type AuthErrorCode = 'denied' | 'failed' | 'unavailable';

/** Reads the OIDC settings; undefined (no sign-in at all) when OIDC_ISSUER is not set. */
export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig | undefined {
  const issuer = env['OIDC_ISSUER']?.trim();
  if (!issuer) {
    if (env['API_TOKEN']) throw new Error('API_TOKEN needs OIDC_ISSUER: without sign-in, the API is open to everyone anyway');
    return undefined;
  }
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required when OIDC_ISSUER is set`);
    return value;
  };
  const url = (name: string, value: string): string => {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`${name} is not a valid URL: ${value}`);
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
      throw new Error(`${name} must use https (http is only accepted for localhost): ${value}`);
    }
    return value.replace(/\/+$/, '');
  };
  const sessionSecret = required('SESSION_SECRET');
  if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters long');
  const apiToken = env['API_TOKEN']?.trim() || undefined;
  if (apiToken !== undefined && apiToken.length < 32) throw new Error('API_TOKEN must be at least 32 characters long');
  const days = Number(env['SESSION_MAX_AGE_DAYS'] || 7);
  if (!(days > 0 && days <= 400)) throw new Error('SESSION_MAX_AGE_DAYS must be a number of days between 1 and 400');
  return {
    issuer: url('OIDC_ISSUER', issuer),
    clientId: required('OIDC_CLIENT_ID'),
    clientSecret: required('OIDC_CLIENT_SECRET'),
    publicUrl: url('PUBLIC_URL', required('PUBLIC_URL')),
    scopes: env['OIDC_SCOPES']?.trim() || 'openid profile email groups',
    allowedGroups: (env['OIDC_ALLOWED_GROUPS'] ?? '').split(',').map((g) => g.trim()).filter(Boolean),
    sessionSecret,
    sessionMaxAgeMs: days * 24 * 3600 * 1000,
    apiToken,
    logoutUrl: env['OIDC_LOGOUT_URL']?.trim() ? url('OIDC_LOGOUT_URL', env['OIDC_LOGOUT_URL'].trim()) : undefined,
  };
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

interface LoginState {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  exp: number;
}

interface Session extends User {
  exp: number;
}

const LOGIN_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;
const JWKS_REFRESH_MS = 60 * 1000;

export class Auth {
  private readonly config: AuthConfig;
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly key: Buffer;
  private readonly secure: boolean;
  private readonly sessionCookie: string;
  private readonly loginCookie: string;
  private readonly apiTokenHash?: Buffer;
  private discovery?: Promise<Discovery>;
  private jwks?: { keys: JsonWebKey[]; fetchedAt: number };

  constructor(config: AuthConfig, options: { fetch?: typeof fetch; now?: () => number } = {}) {
    this.config = config;
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.key = Buffer.from(hkdfSync('sha256', config.sessionSecret, '', 'bookshelf cookies', 32));
    this.secure = config.publicUrl.startsWith('https:');
    // __Host- cookies are bound to this exact host and path, and only exist over HTTPS.
    const prefix = this.secure ? '__Host-' : '';
    this.sessionCookie = `${prefix}bookshelf_session`;
    this.loginCookie = `${prefix}bookshelf_login`;
    this.apiTokenHash = config.apiToken ? sha256(config.apiToken) : undefined;
  }

  get redirectUri(): string {
    return `${this.config.publicUrl}/api/auth/callback`;
  }

  /** The user behind this request: a valid session cookie or the API token. */
  authenticate(req: IncomingMessage): User | undefined {
    const authorization = req.headers.authorization;
    if (authorization !== undefined) {
      const match = /^Bearer\s+(\S+)$/i.exec(authorization);
      if (match && this.apiTokenHash && timingSafeEqual(sha256(match[1]), this.apiTokenHash)) {
        return { sub: 'api-token', name: 'API token', groups: [] };
      }
      return undefined; // a wrong token is never rescued by a cookie
    }
    const session = this.open<Session>('session', readCookie(req, this.sessionCookie));
    if (!session || session.exp <= this.now()) return undefined;
    const { exp: _, ...user } = session;
    return user;
  }

  /** Serves /api/auth/*; false when the path is not one of its routes. */
  async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    const method = req.method ?? 'GET';
    switch (path) {
      case '/api/auth/login':
        if (method !== 'GET') return notAllowed(res, 'GET');
        await this.login(req, res);
        return true;
      case '/api/auth/callback':
        if (method !== 'GET') return notAllowed(res, 'GET');
        await this.callback(req, res);
        return true;
      case '/api/auth/me': {
        if (method !== 'GET') return notAllowed(res, 'GET');
        const user = this.authenticate(req);
        if (user) json(res, 200, { authEnabled: true, user });
        else json(res, 401, errorBody('unauthenticated'));
        return true;
      }
      case '/api/auth/logout':
        if (method !== 'POST') return notAllowed(res, 'POST');
        res.setHeader('Set-Cookie', this.clearCookie(this.sessionCookie));
        json(res, 200, { redirectTo: await this.logoutTarget() });
        return true;
      default:
        return false;
    }
  }

  private async login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let discovery: Discovery;
    try {
      discovery = await this.discover();
    } catch (e) {
      console.error(`OIDC: ${(e as Error).message}`);
      return redirect(res, '/?authError=unavailable');
    }
    const login: LoginState = {
      state: randomToken(),
      nonce: randomToken(),
      verifier: randomToken(48),
      returnTo: safeReturnTo(url.searchParams.get('returnTo')),
      exp: this.now() + LOGIN_TTL_MS,
    };
    const target = new URL(discovery.authorization_endpoint);
    target.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.redirectUri,
      scope: this.config.scopes,
      state: login.state,
      nonce: login.nonce,
      code_challenge: base64url(createHash('sha256').update(login.verifier).digest()),
      code_challenge_method: 'S256',
    }).toString();
    res.setHeader('Set-Cookie', this.cookie(this.loginCookie, this.seal('login', login), LOGIN_TTL_MS, '/api/auth/'));
    redirect(res, target.href);
  }

  private async callback(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const login = this.open<LoginState>('login', readCookie(req, this.loginCookie));
    const clear = this.clearCookie(this.loginCookie, '/api/auth/');
    const fail = (code: AuthErrorCode, reason: string) => {
      console.error(`OIDC sign-in refused: ${reason}`);
      res.setHeader('Set-Cookie', clear);
      redirect(res, `/?authError=${code}`);
    };

    if (!login || login.exp <= this.now() || !params.get('state') || params.get('state') !== login.state) {
      // Typically a second tab finishing an older sign-in: if this browser is signed in, carry on.
      if (this.authenticate(req)) {
        res.setHeader('Set-Cookie', clear);
        return redirect(res, '/');
      }
      return fail('failed', 'missing, expired or mismatched state');
    }
    const providerError = params.get('error');
    if (providerError) return fail(providerError === 'access_denied' ? 'denied' : 'failed', `provider answered ${providerError}`);
    const code = params.get('code');
    if (!code) return fail('failed', 'no authorization code');

    let user: User;
    try {
      user = await this.exchange(code, login);
    } catch (e) {
      return fail(e instanceof Unavailable ? 'unavailable' : 'failed', (e as Error).message);
    }
    const { allowedGroups } = this.config;
    if (allowedGroups.length && !user.groups.some((g) => allowedGroups.includes(g))) {
      return fail('denied', `${user.sub} is in none of the allowed groups`);
    }
    const session: Session = { ...user, exp: this.now() + this.config.sessionMaxAgeMs };
    res.setHeader('Set-Cookie', [clear, this.cookie(this.sessionCookie, this.seal('session', session), this.config.sessionMaxAgeMs)]);
    redirect(res, login.returnTo);
  }

  /** Trades the code for tokens, checks the ID token and reads the user's profile. */
  private async exchange(code: string, login: LoginState): Promise<User> {
    const discovery = await this.discover();
    const { clientId, clientSecret } = this.config;
    // RFC 6749 §2.3.1: both parts are form-encoded before Basic encoding.
    const basic = Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64');
    const tokens = await this.getJson<{ id_token?: unknown; access_token?: unknown; token_type?: unknown }>(discovery.token_endpoint, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: login.verifier }).toString(),
    });
    if (typeof tokens.id_token !== 'string') throw new Error('the token response has no id_token');

    const claims = await this.verifyIdToken(tokens.id_token, login.nonce);
    let profile: Record<string, unknown> = claims;
    // Authelia only puts the essentials in the ID token; name, email and groups come from userinfo.
    if (discovery.userinfo_endpoint && typeof tokens.access_token === 'string') {
      const info = await this.getJson<Record<string, unknown>>(discovery.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json' },
      });
      if (info['sub'] !== claims['sub']) throw new Error('userinfo is about another user than the ID token');
      profile = { ...claims, ...info };
    }
    const sub = String(claims['sub']);
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
    const groups = Array.isArray(profile['groups']) ? profile['groups'].filter((g): g is string => typeof g === 'string') : [];
    return {
      sub,
      name: str(profile['name']) ?? str(profile['preferred_username']) ?? sub,
      ...(str(profile['email']) && { email: str(profile['email']) }),
      groups: groups.slice(0, 100),
    };
  }

  private async verifyIdToken(token: string, nonce: string): Promise<Record<string, unknown>> {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('the ID token is not a signed JWT');
    const [h, p, s] = parts;
    const header = parseJson(h, 'ID token header') as { alg?: unknown; kid?: unknown };
    const alg = ALGORITHMS[String(header.alg)];
    if (!alg) throw new Error(`unsupported ID token algorithm ${String(header.alg)}`);

    const key = await this.signingKey(typeof header.kid === 'string' ? header.kid : undefined, alg.kty);
    const ok = verify(
      alg.hash,
      Buffer.from(`${h}.${p}`),
      { key, ...(alg.kty === 'EC' && { dsaEncoding: 'ieee-p1363' as const }), ...(alg.pss && { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }) },
      Buffer.from(s, 'base64url'),
    );
    if (!ok) throw new Error('bad ID token signature');

    const claims = parseJson(p, 'ID token') as Record<string, unknown>;
    const now = this.now() / 1000;
    const aud = Array.isArray(claims['aud']) ? claims['aud'] : [claims['aud']];
    if (claims['iss'] !== this.config.issuer) throw new Error(`ID token issued by ${String(claims['iss'])}`);
    if (!aud.includes(this.config.clientId)) throw new Error('ID token meant for another client');
    if (aud.length > 1 && claims['azp'] !== undefined && claims['azp'] !== this.config.clientId) throw new Error('ID token azp is another client');
    if (typeof claims['exp'] !== 'number' || claims['exp'] + CLOCK_SKEW_S < now) throw new Error('expired ID token');
    if (typeof claims['iat'] === 'number' && claims['iat'] - CLOCK_SKEW_S > now) throw new Error('ID token issued in the future');
    if (claims['nonce'] !== nonce) throw new Error('ID token nonce does not match');
    if (typeof claims['sub'] !== 'string' || !claims['sub']) throw new Error('ID token without sub');
    return claims;
  }

  /** The provider's public key for `kid`, reloading the key set once if it was rotated. */
  private async signingKey(kid: string | undefined, kty: string): Promise<KeyObject> {
    const discovery = await this.discover();
    const find = () =>
      this.jwks?.keys.find((k) => k.kty === kty && (k['use'] === undefined || k['use'] === 'sig') && (kid === undefined || k['kid'] === kid));
    let jwk = find();
    if (!jwk && (!this.jwks || this.now() - this.jwks.fetchedAt > JWKS_REFRESH_MS)) {
      const set = await this.getJson<{ keys?: unknown }>(discovery.jwks_uri, { headers: { Accept: 'application/json' } });
      if (!Array.isArray(set.keys)) throw new Error('the provider key set has no keys');
      this.jwks = { keys: set.keys as JsonWebKey[], fetchedAt: this.now() };
      jwk = find();
    }
    if (!jwk) throw new Error(`no ${kty} signing key${kid ? ` with kid ${kid}` : ''} in the provider key set`);
    return createPublicKey({ key: jwk, format: 'jwk' });
  }

  /** The provider's discovery document, fetched once (a failure is retried next time). */
  private discover(): Promise<Discovery> {
    this.discovery ??= (async () => {
      const doc = await this.getJson<Partial<Discovery>>(`${this.config.issuer}/.well-known/openid-configuration`, {
        headers: { Accept: 'application/json' },
      });
      if (doc.issuer !== this.config.issuer) {
        throw new Error(`the provider calls itself ${String(doc.issuer)}, not ${this.config.issuer}: check OIDC_ISSUER`);
      }
      for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
        if (typeof doc[field] !== 'string') throw new Error(`the discovery document has no ${field}`);
      }
      return doc as Discovery;
    })().catch((e: unknown) => {
      this.discovery = undefined;
      throw e;
    });
    return this.discovery;
  }

  private async logoutTarget(): Promise<string> {
    if (this.config.logoutUrl) return this.config.logoutUrl;
    const afterwards = '/?signedOut=1';
    try {
      const { end_session_endpoint: endpoint } = await this.discover();
      if (endpoint) {
        const url = new URL(endpoint);
        url.searchParams.set('client_id', this.config.clientId);
        url.searchParams.set('post_logout_redirect_uri', this.config.publicUrl + afterwards);
        return url.href;
      }
    } catch {
      // Provider unreachable: the local session is closed anyway.
    }
    return afterwards;
  }

  private async getJson<T>(url: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await this.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new Unavailable(`could not reach ${new URL(url).host}`);
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: unknown; error_description?: unknown };
      const detail = [body.error, body.error_description].filter((v) => typeof v === 'string').join(': ');
      throw new Error(`${new URL(url).pathname} answered ${res.status}${detail ? ` (${detail})` : ''}`);
    }
    try {
      return (await res.json()) as T;
    } catch {
      throw new Error(`${new URL(url).pathname} did not answer JSON`);
    }
  }

  /** Encrypts and authenticates a cookie value; `purpose` keeps one kind of cookie from passing for another. */
  private seal(purpose: string, value: unknown): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(purpose));
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return base64url(Buffer.concat([iv, cipher.getAuthTag(), data]));
  }

  private open<T>(purpose: string, sealed: string | undefined): T | undefined {
    if (!sealed) return undefined;
    try {
      const raw = Buffer.from(sealed, 'base64url');
      if (raw.length < 29) return undefined;
      const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(purpose));
      decipher.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as T;
    } catch {
      return undefined; // tampered, or encrypted with another SESSION_SECRET
    }
  }

  private cookie(name: string, value: string, maxAgeMs: number, path = '/'): string {
    // __Host- cookies must have Path=/.
    const cookiePath = name.startsWith('__Host-') ? '/' : path;
    return `${name}=${value}; Path=${cookiePath}; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; SameSite=Lax${this.secure ? '; Secure' : ''}`;
  }

  private clearCookie(name: string, path = '/'): string {
    return this.cookie(name, '', 0, path);
  }
}

class Unavailable extends Error {}

const ALGORITHMS: Record<string, { hash: string; kty: 'RSA' | 'EC'; pss?: boolean }> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  PS256: { hash: 'sha256', kty: 'RSA', pss: true },
  PS384: { hash: 'sha384', kty: 'RSA', pss: true },
  PS512: { hash: 'sha512', kty: 'RSA', pss: true },
  ES256: { hash: 'sha256', kty: 'EC' },
  ES384: { hash: 'sha384', kty: 'EC' },
  ES512: { hash: 'sha512', kty: 'EC' },
};

/** Only a path of this site, so the sign-in can't be used to send someone elsewhere. */
export function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\0-\x1f]/.test(value)) return '/';
  if (value === '/api' || value.startsWith('/api/')) return '/';
  return value.slice(0, 2000);
}

function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

function parseJson(segment: string, what: string): unknown {
  try {
    const value: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (typeof value !== 'object' || value === null) throw new Error();
    return value;
  } catch {
    throw new Error(`unreadable ${what}`);
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest();
const base64url = (data: Buffer) => data.toString('base64url');
const randomToken = (bytes = 32) => base64url(randomBytes(bytes));

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function notAllowed(res: ServerResponse, allow: string): true {
  res.setHeader('Allow', allow);
  json(res, 405, errorBody('methodNotAllowed'));
  return true;
}
