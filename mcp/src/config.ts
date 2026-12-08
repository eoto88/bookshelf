import { randomBytes } from 'node:crypto';

/** Everything the server reads from its environment, checked once at startup. */
export interface Config {
  /** Base address of the bookshelf REST API, the only process that writes the library. */
  apiUrl: string;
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
  return {
    apiUrl: apiUrl.replace(/\/+$/, ''),
    secret: secret ? Buffer.from(secret, 'utf8') : randomBytes(32),
    confirmationTtlMs: 5 * 60 * 1000,
  };
}
