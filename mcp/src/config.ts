import { randomBytes } from 'node:crypto';

/** Everything the server reads from its environment, checked once at startup. */
export interface Config {
  /** Base address of the bookshelf REST API, the only process that writes the library. */
  apiUrl: string;
  /** Bearer token for an API protected by OpenID Connect (the API's API_TOKEN). */
  apiToken?: string;
  /** BOOKSHELF_MCP_READONLY=true: write tools are not even registered. */
  readOnly: boolean;
  /** Key that signs confirmation tokens. Random per process unless given. */
  secret: Buffer;
  /** How long a preview's confirmation token stays valid. */
  confirmationTtlMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiUrl = env['BOOKSHELF_API_URL'] ?? 'http://localhost:3000';
  let parsed: URL;
  try {
    parsed = new URL(apiUrl);
  } catch {
    throw new Error(`BOOKSHELF_API_URL is not a valid URL: ${apiUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`BOOKSHELF_API_URL must use http or https: ${apiUrl}`);
  }
  const secret = env['BOOKSHELF_MCP_SECRET'];
  if (secret !== undefined && secret.length < 32) {
    throw new Error('BOOKSHELF_MCP_SECRET must be at least 32 characters long');
  }
  const apiToken = env['BOOKSHELF_API_TOKEN']?.trim() || undefined;
  if (apiToken !== undefined && parsed.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
    // The token opens the whole library: it must not cross a network in clear text.
    throw new Error(`BOOKSHELF_API_TOKEN is only sent over https (or to localhost), not to ${apiUrl}`);
  }
  return {
    apiUrl: apiUrl.replace(/\/+$/, ''),
    apiToken,
    readOnly: parseBoolean(env['BOOKSHELF_MCP_READONLY'], 'BOOKSHELF_MCP_READONLY'),
    secret: secret ? Buffer.from(secret, 'utf8') : randomBytes(32),
    confirmationTtlMs: 5 * 60 * 1000,
  };
}

/** Only clear values are accepted: a typo must not silently turn read-only mode off. */
function parseBoolean(value: string | undefined, name: string): boolean {
  if (value === undefined || value === '') return false;
  const v = value.trim().toLowerCase();
  if (['true', '1', 'yes'].includes(v)) return true;
  if (['false', '0', 'no'].includes(v)) return false;
  throw new Error(`${name} must be true or false, got "${value}"`);
}
