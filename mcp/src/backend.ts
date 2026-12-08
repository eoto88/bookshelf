import type { Book } from '../../src/app/models/book.ts';

export type { Book };

/** A book as sent for creation: the API fills in id, addedOn and history. */
export type NewBook = Omit<Book, 'id' | 'addedOn' | 'history'>;

/**
 * Where the library lives. The tools only know this interface, so the storage can change
 * (another API, a database, a test double) without touching them.
 */
export interface LibraryBackend {
  list(): Promise<Book[]>;
  /** Undefined when no book has this id. */
  get(id: string): Promise<Book | undefined>;
  create(book: NewBook): Promise<Book>;
  replace(book: Book): Promise<Book>;
}

/** The library could not be read or written. The message is written for the model. */
export class BackendError extends Error {}

/**
 * Talks to the bookshelf REST API (server/app.ts). The API stays the only process that
 * writes data/books.json: opening the file here too would let each process overwrite
 * the other's changes, since both keep the whole collection in memory.
 */
export class HttpBackend implements LibraryBackend {
  private readonly baseUrl: string;
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
    this.baseUrl = baseUrl;
    this.fetch = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async list(): Promise<Book[]> {
    return (await this.request('GET', '/api/books')) as Book[];
  }

  async get(id: string): Promise<Book | undefined> {
    try {
      return (await this.request('GET', `/api/books/${encodeURIComponent(id)}`)) as Book;
    } catch (e) {
      if (e instanceof NotFound) return undefined;
      throw e;
    }
  }

  async create(book: NewBook): Promise<Book> {
    return (await this.request('POST', '/api/books', book)) as Book;
  }

  async replace(book: Book): Promise<Book> {
    return (await this.request('PUT', `/api/books/${encodeURIComponent(book.id)}`, book)) as Book;
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetch(this.baseUrl + path, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new BackendError(
        `The bookshelf API is not reachable at ${this.baseUrl}. ` +
          'Ask the user to start it (npm run serveur in the bookshelf folder) and try again.',
      );
    }
    if (res.status === 404) throw new NotFound();
    if (!res.ok) {
      const detail = await res
        .json()
        .then((b: { error?: unknown }) => (typeof b.error === 'string' ? b.error : undefined))
        .catch(() => undefined);
      throw new BackendError(`The bookshelf API refused the request (${res.status}${detail ? `: ${detail}` : ''}).`);
    }
    return res.json();
  }
}

class NotFound extends Error {}
