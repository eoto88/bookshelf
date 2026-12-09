import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize as normalizePath } from 'node:path';
import type { Auth } from './auth.ts';
import { COVERS_PATH, CoverStore, isLocalCover } from './covers.ts';
import { type Book, BookDb } from './db.ts';
import { ApiError, errorBody } from './errors.ts';
import { searchGoogleBooks } from './google-books.ts';

const MAX_BODY = 10 * 1024 * 1024; // 10 Mo, large enough for thousands of books

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * REST API for the bookshelf:
 *
 *   GET    /api/books          every book
 *   GET    /api/books/:id      one book
 *   POST   /api/books          add a book (201)
 *   PUT    /api/books/:id      replace a book; with If-Match: "<version>", only if nobody changed it since (else 409)
 *   DELETE /api/books/:id      remove a book (204)
 *   POST   /api/books/import   add a list of books, skipping duplicates
 *   PUT    /api/books/:id/cover  { url } — download that cover and keep it on the server
 *   GET    /api/covers/:file   a saved cover
 *   GET    /api/lookup/google?q=…  Google Books search, with the server's API key
 *
 *   GET    /api/health         always public, for health checks
 *   /api/auth/…              sign-in with OpenID Connect (see auth.ts)
 *
 * With `auth`, every other /api route needs a session or the API token (401 otherwise).
 * Anything else is served from `staticDir` (the built Angular app) when given.
 */
export interface HandlerOptions {
  staticDir?: string;
  /** OpenID Connect sign-in; without it, the API is open to anyone who can reach it. */
  auth?: Auth;
  googleBooksKey?: string;
  /** Replaces the network in tests. */
  fetch?: typeof fetch;
}

export function createHandler(db: BookDb, covers: CoverStore, options: HandlerOptions = {}) {
  const { staticDir } = options;
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/health') {
          if (req.method !== 'GET' && req.method !== 'HEAD') return notAllowed(res, 'GET');
          return send(res, 200, { status: 'ok' });
        }
        if (url.pathname.startsWith('/api/auth/')) {
          if (options.auth) {
            if (await options.auth.handle(req, res, url.pathname)) return;
          } else if (url.pathname === '/api/auth/me') {
            return send(res, 200, { authEnabled: false });
          }
          return send(res, 404, errorBody('notFound'));
        }
        if (options.auth && !options.auth.authenticate(req)) {
          return send(res, 401, errorBody('unauthenticated'), { 'WWW-Authenticate': 'Bearer realm="bookshelf"' });
        }
        if (url.pathname === '/api/lookup/google') {
          if (req.method !== 'GET') return notAllowed(res, 'GET');
          await searchGoogleBooks(url.searchParams, res, { apiKey: options.googleBooksKey, fetch: options.fetch });
        } else {
          await handleApi(db, covers, req, res, url.pathname);
        }
      } else if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) {
        await serveStatic(staticDir, url.pathname, res);
      } else {
        send(res, 404, errorBody('notFound'));
      }
    } catch (e) {
      if (e instanceof ApiError) {
        send(res, e.status, errorBody(e.code, e.params));
      } else {
        console.error(e);
        send(res, 500, errorBody('internalError'));
      }
    }
  };
}

async function handleApi(db: BookDb, covers: CoverStore, req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const method = req.method ?? 'GET';

  if (path.startsWith(COVERS_PATH)) {
    if (method !== 'GET' && method !== 'HEAD') return notAllowed(res, 'GET');
    if (!(await covers.serve(path.slice(COVERS_PATH.length), res))) send(res, 404, errorBody('coverNotFound'));
    return;
  }

  const [, , resource, rawId, sub, extra] = path.split('/');
  const id = rawId ? decodeURIComponent(rawId) : undefined;
  if (resource !== 'books' || extra !== undefined) return send(res, 404, errorBody('notFound'));

  if (id === undefined || id === '') {
    if (method === 'GET') return send(res, 200, db.list());
    if (method === 'POST') return send(res, 201, await db.create(await readJson(req)));
    return notAllowed(res, 'GET, POST');
  }
  if (id === 'import' && sub === undefined) {
    if (method === 'POST') return send(res, 200, await db.import(await readJson(req)));
    return notAllowed(res, 'POST');
  }
  if (sub === 'cover') {
    if (method !== 'PUT') return notAllowed(res, 'PUT');
    const body = (await readJson(req)) as { url?: unknown } | null;
    if (typeof body?.url !== 'string') throw new ApiError(400, 'urlMissing');
    if (!db.get(id)) throw new ApiError(404, 'bookNotFound');
    const saved = await covers.download(id, body.url);
    const book = db.get(id);
    if (!book) {
      await covers.remove(saved.url); // deleted while downloading
      throw new ApiError(404, 'bookNotFound');
    }
    const previous = book.coverUrl;
    const updated = await db.replace(id, { ...book, coverUrl: saved.url, coverSource: body.url, coverWidth: saved.width });
    await covers.remove(previous);
    return send(res, 200, updated);
  }
  if (sub !== undefined) return send(res, 404, errorBody('notFound'));

  if (method === 'GET') {
    const book = db.get(id);
    return book ? send(res, 200, book, etag(book)) : send(res, 404, errorBody('bookNotFound'));
  }
  if (method === 'PUT') {
    const previous = db.get(id);
    let input = await readJson(req);
    // A device that hasn't refreshed yet still knows the cover by its original address:
    // keep the saved copy instead of going back to the external one.
    if (previous?.coverSource && isLocalCover(previous.coverUrl) && (input as Book | null)?.coverUrl === previous.coverSource) {
      input = { ...(input as Book), coverUrl: previous.coverUrl, coverSource: previous.coverSource, coverWidth: previous.coverWidth };
    }
    const updated = await db.replace(id, input, expectedVersion(req));
    if (isLocalCover(previous?.coverUrl) && previous.coverUrl !== updated.coverUrl) await covers.remove(previous.coverUrl);
    return send(res, 200, updated, etag(updated));
  }
  if (method === 'DELETE') {
    const previous = db.get(id)?.coverUrl;
    await db.remove(id);
    await covers.remove(previous);
    res.writeHead(204).end();
    return;
  }
  notAllowed(res, 'GET, PUT, DELETE');
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.includes('application/json')) {
    throw new ApiError(415, 'jsonRequired');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, 'bodyTooLarge');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'invalidJson');
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

/** The book's version as an HTTP entity tag, so standard clients can send it back in If-Match. */
function etag(book: Book): Record<string, string> {
  return { ETag: `"${book.version ?? 1}"` };
}

/** Version from If-Match ("3", 3 or W/"3"); undefined when absent or "*". */
function expectedVersion(req: IncomingMessage): number | undefined {
  const header = req.headers['if-match']?.trim();
  if (!header || header === '*') return undefined;
  const match = /^(?:W\/)?"?(\d{1,15})"?$/.exec(header);
  if (!match) throw new ApiError(400, 'invalidField', { field: 'If-Match' });
  return Number(match[1]);
}

function notAllowed(res: ServerResponse, allow: string): void {
  res.setHeader('Allow', allow);
  send(res, 405, errorBody('methodNotAllowed'));
}

/** Serves the built app; unknown paths fall back to index.html so client-side routes work. */
async function serveStatic(root: string, pathname: string, res: ServerResponse): Promise<void> {
  const safe = normalizePath(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(root, safe);
  if (!file.startsWith(root)) return send(res, 403, errorBody('forbidden'));
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) file = join(root, 'index.html');
  const isIndex = file.endsWith('index.html');
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    // Angular file names contain a content hash, so they can be cached for good. index.html can't.
    'Cache-Control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  createReadStream(file).pipe(res);
}
