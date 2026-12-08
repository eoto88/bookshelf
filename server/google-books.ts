import { errorBody } from './errors.ts';
import type { ServerResponse } from 'node:http';

const VOLUMES = 'https://www.googleapis.com/books/v1/volumes';
const ALLOWED_PARAMS = ['q', 'maxResults', 'printType', 'langRestrict', 'startIndex'];
const TIMEOUT_MS = 10_000;

/**
 * Forwards a Google Books search, adding the API key from the server's environment
 * (GOOGLE_BOOKS_API_KEY) so it never reaches the browser. Without a key the search
 * still works, on Google's shared anonymous quota.
 */
export async function searchGoogleBooks(
  params: URLSearchParams,
  res: ServerResponse,
  options: { apiKey?: string; fetch?: typeof fetch } = {},
): Promise<void> {
  const query = new URLSearchParams();
  for (const name of ALLOWED_PARAMS) {
    const value = params.get(name);
    if (value !== null) query.set(name, value);
  }
  if (!query.get('q')) return reply(res, 400, errorBody('queryMissing'));
  if (options.apiKey) query.set('key', options.apiKey);

  let upstream: Response;
  try {
    upstream = await (options.fetch ?? fetch)(`${VOLUMES}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return reply(res, 502, errorBody('googleUnreachable'));
  }
  const body = await upstream.text();
  res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
