import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createHandler } from './app.ts';
import { Auth, type AuthConfig, loadAuthConfig, safeReturnTo } from './auth.ts';
import { CoverStore } from './covers.ts';
import { BookDb } from './db.ts';

const ISSUER = 'https://auth.example.com';
const SECRET = 's'.repeat(32);
const API_TOKEN = 't'.repeat(40);

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims: Record<string, unknown>, key = privateKey, kid = 'k1'): string {
  const head = `${b64({ alg: 'RS256', kid, typ: 'JWT' })}.${b64(claims)}`;
  return `${head}.${sign('sha256', Buffer.from(head), key).toString('base64url')}`;
}

/**
 * Stand-in for Authelia. `authorize` records what the API asked for; the token endpoint
 * checks the client secret and PKCE, then returns an ID token that `provider.idToken` can spoil.
 */
const provider = {
  nonce: '',
  challenge: '',
  user: { sub: 'u-1', preferred_username: 'marie', name: 'Marie', email: 'marie@example.com', groups: ['famille'] } as Record<string, unknown>,
  idToken: (claims: Record<string, unknown>) => jwt(claims),
  reachable: true,
};
const fakeFetch = (async (input: URL | string, init: RequestInit = {}) => {
  const url = new URL(String(input));
  if (!provider.reachable) throw new TypeError('fetch failed');
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  switch (url.pathname) {
    case '/.well-known/openid-configuration':
      return reply({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/api/oidc/authorization`,
        token_endpoint: `${ISSUER}/api/oidc/token`,
        userinfo_endpoint: `${ISSUER}/api/oidc/userinfo`,
        jwks_uri: `${ISSUER}/jwks.json`,
      });
    case '/jwks.json':
      return reply({ keys: [jwk] });
    case '/api/oidc/token': {
      const headers = new Headers(init.headers);
      if (headers.get('authorization') !== `Basic ${Buffer.from('bookshelf:client-secret').toString('base64')}`) {
        return reply({ error: 'invalid_client' }, 401);
      }
      const form = new URLSearchParams(String(init.body));
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (form.get('code') !== 'good-code' || challenge !== provider.challenge || form.get('redirect_uri') !== 'https://books.example.com/api/auth/callback') {
        return reply({ error: 'invalid_grant' }, 400);
      }
      const now = Math.floor(Date.now() / 1000);
      return reply({
        access_token: 'access-1',
        token_type: 'bearer',
        id_token: provider.idToken({ iss: ISSUER, aud: ['bookshelf'], sub: provider.user['sub'], exp: now + 300, iat: now, nonce: provider.nonce }),
      });
    }
    case '/api/oidc/userinfo':
      if (new Headers(init.headers).get('authorization') !== 'Bearer access-1') return reply({ error: 'invalid_token' }, 401);
      return reply(provider.user);
  }
  return reply({}, 404);
}) as unknown as typeof fetch;

const config = (overrides: Partial<AuthConfig> = {}): AuthConfig => ({
  issuer: ISSUER,
  clientId: 'bookshelf',
  clientSecret: 'client-secret',
  publicUrl: 'https://books.example.com',
  scopes: 'openid profile email groups',
  allowedGroups: ['famille'],
  sessionSecret: SECRET,
  sessionMaxAgeMs: 7 * 24 * 3600 * 1000,
  apiToken: API_TOKEN,
  ...overrides,
});

describe('OpenID Connect sign-in', () => {
  let dir: string;
  let server: Server;
  let base: string;
  let now = Date.now();

  const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, redirect: 'manual' });
  const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));

  /** Goes through the whole sign-in; returns the callback's answer and the cookies it set. */
  async function signIn(returnTo = '/livre/1', callback: (state: string) => string = (state) => `code=good-code&state=${state}`) {
    const start = await get(`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
    assert.equal(start.status, 302);
    const target = new URL(start.headers.get('location')!);
    provider.nonce = target.searchParams.get('nonce')!;
    provider.challenge = target.searchParams.get('code_challenge')!;
    const loginCookie = cookiesOf(start).join('; ');
    const end = await get(`/api/auth/callback?${callback(target.searchParams.get('state')!)}`, { cookie: loginCookie });
    return { start, target, end, session: cookiesOf(end).join('; ') };
  }

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bookshelf-auth-'));
    const auth = new Auth(config(), { fetch: fakeFetch, now: () => now });
    server = createServer(createHandler(await BookDb.open(join(dir, 'books.json')), await CoverStore.open(join(dir, 'covers')), { auth }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    server.close();
    await rm(dir, { recursive: true });
  });
  beforeEach(() => {
    now = Date.now();
    provider.reachable = true;
    provider.idToken = (claims) => jwt(claims);
    provider.user = { sub: 'u-1', preferred_username: 'marie', name: 'Marie', email: 'marie@example.com', groups: ['famille'] };
  });

  it('refuses the API without a session, but keeps the health check public', async () => {
    const books = await get('/api/books');
    assert.equal(books.status, 401);
    assert.equal((await books.json()).code, 'unauthenticated');
    assert.equal((await get('/api/covers/x.jpg')).status, 401);
    assert.equal((await get('/api/lookup/google?q=dune')).status, 401);
    assert.equal((await get('/api/auth/me')).status, 401);
    assert.equal((await get('/api/health')).status, 200);
  });

  it('sends the browser to the provider with state, nonce and PKCE', async () => {
    const { target, start } = await signIn();
    assert.equal(target.origin + target.pathname, `${ISSUER}/api/oidc/authorization`);
    assert.equal(target.searchParams.get('client_id'), 'bookshelf');
    assert.equal(target.searchParams.get('redirect_uri'), 'https://books.example.com/api/auth/callback');
    assert.equal(target.searchParams.get('response_type'), 'code');
    assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(target.searchParams.get('scope'), 'openid profile email groups');
    const cookie = start.headers.getSetCookie()[0];
    assert.match(cookie, /^__Host-bookshelf_login=/);
    assert.match(cookie, /HttpOnly; SameSite=Lax; Secure/);
  });

  it('opens a session after a valid sign-in and goes back where the user was', async () => {
    const { end, session } = await signIn('/livre/1');
    assert.equal(end.status, 302);
    assert.equal(end.headers.get('location'), '/livre/1');
    assert.match(session, /^__Host-bookshelf_session=/);
    assert.equal((await get('/api/books', { cookie: session })).status, 200);
    const me = await (await get('/api/auth/me', { cookie: session })).json();
    assert.deepEqual(me, { authEnabled: true, user: { sub: 'u-1', name: 'Marie', email: 'marie@example.com', groups: ['famille'] } });
  });

  it('keeps the session unreadable and refuses a tampered one', async () => {
    const { session } = await signIn();
    assert.doesNotMatch(Buffer.from(session.split('=')[1], 'base64url').toString('latin1'), /Marie|famille/);
    const value = session.split('=')[1];
    const flipped = value.slice(0, 20) + (value[20] === 'A' ? 'B' : 'A') + value.slice(21);
    assert.equal((await get('/api/books', { cookie: `__Host-bookshelf_session=${flipped}` })).status, 401);
    // The login cookie can't pass for a session.
    const start = await get('/api/auth/login');
    const login = cookiesOf(start)[0].split('=')[1];
    assert.equal((await get('/api/books', { cookie: `__Host-bookshelf_session=${login}` })).status, 401);
  });

  it('ends the session at its expiry date', async () => {
    const { session } = await signIn();
    now += 8 * 24 * 3600 * 1000;
    assert.equal((await get('/api/books', { cookie: session })).status, 401);
  });

  it('refuses users outside the allowed groups', async () => {
    provider.user = { ...provider.user, groups: ['invites'] };
    const { end, session } = await signIn();
    assert.equal(end.headers.get('location'), '/?authError=denied');
    assert.equal(session, '');
  });

  for (const [name, spoil] of [
    ['a signature from another key', (c: Record<string, unknown>) => jwt(c, other.privateKey)],
    ['another nonce', (c: Record<string, unknown>) => jwt({ ...c, nonce: 'replayed' })],
    ['another audience', (c: Record<string, unknown>) => jwt({ ...c, aud: 'other-app' })],
    ['another issuer', (c: Record<string, unknown>) => jwt({ ...c, iss: 'https://evil.example.com' })],
    ['an expired token', (c: Record<string, unknown>) => jwt({ ...c, exp: Math.floor(Date.now() / 1000) - 3600 })],
    ['alg none', (c: Record<string, unknown>) => `${b64({ alg: 'none' })}.${b64(c)}.`],
  ] as const) {
    it(`refuses an ID token with ${name}`, async () => {
      provider.idToken = spoil;
      const { end, session } = await signIn();
      assert.equal(end.headers.get('location'), '/?authError=failed');
      assert.equal(session, '');
    });
  }

  it('refuses a callback with the wrong state, a provider error or a wrong code', async () => {
    assert.equal((await signIn('/', () => 'code=good-code&state=forged')).end.headers.get('location'), '/?authError=failed');
    assert.equal((await signIn('/', (s) => `error=access_denied&state=${s}`)).end.headers.get('location'), '/?authError=denied');
    assert.equal((await signIn('/', (s) => `code=stolen&state=${s}`)).end.headers.get('location'), '/?authError=failed');
    assert.equal((await get('/api/auth/callback?code=good-code&state=x')).headers.get('location'), '/?authError=failed');
  });

  it('says so when the provider is unreachable', async () => {
    // Discovery is kept once loaded, so the provider goes down between the redirect and the callback.
    const { end } = await signIn('/', (state) => {
      provider.reachable = false;
      return `code=good-code&state=${state}`;
    });
    assert.equal(end.headers.get('location'), '/?authError=unavailable');

    // Never reached at all: the sign-in can't even start.
    const fresh = new Auth(config(), { fetch: fakeFetch });
    const res = { headers: {} as Record<string, unknown>, writeHead(_: number, h: Record<string, unknown>) { this.headers = h; return this; }, setHeader() {}, end() {} };
    await fresh.handle({ method: 'GET', url: '/api/auth/login', headers: {} } as never, res as never, '/api/auth/login');
    assert.equal(res.headers['Location'], '/?authError=unavailable');
  });

  it('only returns to paths of this site', async () => {
    assert.equal((await signIn('https://evil.example.com/')).end.headers.get('location'), '/');
    assert.equal(safeReturnTo('//evil.example.com'), '/');
    assert.equal(safeReturnTo('/\\evil.example.com'), '/');
    assert.equal(safeReturnTo('/api/auth/logout'), '/');
    assert.equal(safeReturnTo('/livre/42?x=1'), '/livre/42?x=1');
  });

  it('accepts the API token, and only that one', async () => {
    assert.equal((await get('/api/books', { authorization: `Bearer ${API_TOKEN}` })).status, 200);
    assert.equal((await get('/api/books', { authorization: 'Bearer wrong' })).status, 401);
    // A wrong token is not rescued by a valid cookie.
    const { session } = await signIn();
    assert.equal((await get('/api/books', { authorization: 'Bearer wrong', cookie: session })).status, 401);
  });

  it('signs out by clearing the session', async () => {
    const { session } = await signIn();
    const res = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { cookie: session } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { redirectTo: '/?signedOut=1' });
    assert.match(res.headers.getSetCookie()[0], /^__Host-bookshelf_session=; Path=\/; Max-Age=0/);
  });
});

describe('without OIDC configured', () => {
  it('leaves the API open and says sign-in is off', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bookshelf-auth-'));
    const server = createServer(createHandler(await BookDb.open(join(dir, 'books.json')), await CoverStore.open(join(dir, 'covers'))));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      assert.equal((await fetch(base + '/api/books')).status, 200);
      assert.deepEqual(await (await fetch(base + '/api/auth/me')).json(), { authEnabled: false });
      assert.equal((await fetch(base + '/api/auth/login', { redirect: 'manual' })).status, 404);
    } finally {
      server.close();
      await rm(dir, { recursive: true });
    }
  });
});

describe('loadAuthConfig', () => {
  const env = {
    OIDC_ISSUER: 'https://auth.example.com/',
    OIDC_CLIENT_ID: 'bookshelf',
    OIDC_CLIENT_SECRET: 'x',
    PUBLIC_URL: 'https://books.example.com',
    SESSION_SECRET: SECRET,
  };

  it('is off without OIDC_ISSUER', () => {
    assert.equal(loadAuthConfig({}), undefined);
    assert.throws(() => loadAuthConfig({ API_TOKEN }), /API_TOKEN needs OIDC_ISSUER/);
  });

  it('reads a complete configuration', () => {
    const c = loadAuthConfig({ ...env, OIDC_ALLOWED_GROUPS: 'famille, amis', SESSION_MAX_AGE_DAYS: '30' })!;
    assert.equal(c.issuer, 'https://auth.example.com');
    assert.deepEqual(c.allowedGroups, ['famille', 'amis']);
    assert.equal(c.sessionMaxAgeMs, 30 * 24 * 3600 * 1000);
    assert.equal(c.scopes, 'openid profile email groups');
  });

  it('stops on a missing or weak setting', () => {
    assert.throws(() => loadAuthConfig({ ...env, OIDC_CLIENT_SECRET: '' }), /OIDC_CLIENT_SECRET is required/);
    assert.throws(() => loadAuthConfig({ ...env, SESSION_SECRET: 'short' }), /at least 32/);
    assert.throws(() => loadAuthConfig({ ...env, API_TOKEN: 'short' }), /API_TOKEN must be at least 32/);
    assert.throws(() => loadAuthConfig({ ...env, PUBLIC_URL: 'http://books.example.com' }), /must use https/);
    assert.throws(() => loadAuthConfig({ ...env, SESSION_MAX_AGE_DAYS: 'week' }), /SESSION_MAX_AGE_DAYS/);
    assert.ok(loadAuthConfig({ ...env, PUBLIC_URL: 'http://localhost:4200' }));
  });
});
