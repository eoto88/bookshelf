/** Everything the server reads from its environment, checked once at startup. */
export interface Config {
  /** Base address of the bookshelf REST API, the only process that writes the library. */
  apiUrl: string;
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
  return { apiUrl: apiUrl.replace(/\/+$/, '') };
}
