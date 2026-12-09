import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { Book, BookDraft, Loan, type Reading, type StatusChoice, isOverdue, localDay, newId, withStatus } from '../models/book';
import { BookApi, describeError, isVersionConflict } from './book-api';
import { collator } from '../collation';
import { I18n } from '../i18n/i18n';

/** Local copy of the shelf, shown instantly at start-up and when the server can't be reached. */
/** Books kept in the browser for offline use; forgotten when the user signs out. */
export const BOOK_CACHE_KEY = 'bookshelf.books.v1';
const STORAGE_KEY = BOOK_CACHE_KEY;
/** Set once the books kept in this browser have been sent to the server. */
const MIGRATED_KEY = 'bookshelf.migratedToServer';

/** True for covers still loaded from an external site rather than from our server. */
export const isRemoteCover = (url: string | undefined): url is string => !!url && /^https?:\/\//.test(url);

/**
 * The shelf, saved by the Node.js API (server/) in a JSON file.
 *
 * Changes are applied on screen immediately, then sent to the server one after the
 * other, in order. If a save fails, `syncError` says why; `refresh()` reloads the
 * server's version.
 *
 * Each save sends the version of the book it is based on, and the version the server gives
 * back is kept. If the book was changed elsewhere in between (another device, Claude through
 * the MCP server), the server refuses the save instead of erasing that change, and the shelf
 * is reloaded.
 */
@Injectable({ providedIn: 'root' })
export class BookStore {
  private readonly api = inject(BookApi);
  private readonly t = inject(I18n).t;
  private readonly _books = signal<Book[]>(this.readCache());
  private readonly _syncError = signal<string | null>(null);
  private writes: Promise<unknown> = Promise.resolve();
  private pendingWrites = 0;

  readonly books = this._books.asReadonly();
  /** Why the last exchange with the server failed, or null when everything is saved. */
  readonly syncError = this._syncError.asReadonly();
  /** Resolves once the first load from the server is done (successful or not). */
  readonly ready: Promise<void>;

  /**
   * Books whose cover should be (re)downloaded: still loaded from Open Library or Google Books,
   * or saved before covers were fetched in high quality (their width was not measured then).
   */
  readonly coversToFetch = computed(() =>
    this._books().filter((b) => isRemoteCover(b.coverUrl) || (!!b.coverSource && b.coverWidth === undefined)),
  );

  readonly stats = computed(() => {
    const books = this._books();
    const lent = books.filter((b) => b.loan);
    return {
      total: books.length,
      available: books.length - lent.length,
      lent: lent.length,
      overdue: lent.filter((b) => isOverdue(b)).length,
    };
  });
  readonly genres = computed(() =>
    [...new Set(this._books().map((b) => b.genre).filter((g): g is string => !!g))].sort(collator.compare),
  );
  readonly friends = computed(() =>
    [
      ...new Set(
        this._books().flatMap((b) => [
          ...(b.loan ? [b.loan.friend] : []),
          ...b.history.map((h) => h.friend),
        ]),
      ),
    ].sort(collator.compare),
  );

  constructor() {
    effect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(this._books())));
    this.ready = this.init();

    // Pick up changes made on another device when coming back to the app.
    const onVisible = () => document.visibilityState === 'visible' && this.refresh();
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onVisible));
  }

  /** Reloads the shelf from the server, unless local changes are still being sent. */
  async refresh(): Promise<void> {
    if (this.pendingWrites) return;
    try {
      const books = await this.api.list();
      if (!this.pendingWrites) this._books.set(books);
      this._syncError.set(null);
    } catch (e) {
      this._syncError.set(describeError(e, this.t));
    }
  }

  add(draft: BookDraft): Book {
    const book: Book = {
      ...draft,
      id: newId(),
      addedOn: new Date().toISOString(),
      history: [],
    };
    this._books.update((list) => [...list, book]);
    this.save(() => this.api.create(book));
    return book;
  }

  /** Merges the given fields into a book; fields not present are left untouched. */
  update(id: string, draft: Partial<BookDraft>): void {
    this.patch(id, (b) => ({ ...b, ...draft }));
  }

  remove(id: string): Book | undefined {
    const book = this._books().find((b) => b.id === id);
    if (!book) return undefined;
    this._books.update((list) => list.filter((b) => b.id !== id));
    this.save(() => this.api.remove(id));
    return book;
  }

  restore(book: Book): void {
    this._books.update((list) => [...list, book]);
    this.save(() => this.api.create(book));
  }

  /** Changes the reading status, with the same date rules as the MCP server (see withStatus). */
  setReadingStatus(id: string, status: StatusChoice): void {
    this.patch(id, (b) => ({ ...b, reading: withStatus(b.reading, { status }, localDay()) }));
  }

  /** Sets the 1–5 rating, or removes it with undefined. */
  rate(id: string, rating: number | undefined): void {
    this.patch(id, (b) => {
      const { rating: _, ...rest } = b.reading ?? {};
      const reading: Reading = rating === undefined ? rest : { ...rest, rating };
      return { ...b, reading: Object.keys(reading).length ? reading : undefined };
    });
  }

  lend(id: string, loan: Loan): void {
    this.patch(id, (b) => ({ ...b, loan }));
  }

  returnBook(id: string): void {
    this.patch(id, (b) =>
      b.loan
        ? {
            ...b,
            loan: undefined,
            history: [{ ...b.loan, returnedOn: new Date().toISOString() }, ...b.history],
          }
        : b,
    );
  }

  /**
   * Has the server download the book's external cover and keep its own copy.
   * Rejects with a translated message when the download fails; the external cover is then kept.
   */
  async cacheCover(id: string): Promise<void> {
    const book = this._books().find((b) => b.id === id);
    const url = isRemoteCover(book?.coverUrl) ? book.coverUrl : book?.coverSource;
    if (!url) return;
    try {
      const saved = await this.enqueue(() => this.api.cacheCover(id, url));
      this._books.update((list) => list.map((b) => (b.id === id ? saved : b)));
    } catch (e) {
      throw new Error(describeError(e, this.t));
    }
  }

  /** Saves every cover listed in `coversToFetch` on the server, in high quality, one after the other. */
  async cacheAllCovers(onProgress: (done: number, total: number) => void): Promise<{ saved: number; failed: number }> {
    const ids = this.coversToFetch().map((b) => b.id);
    let saved = 0;
    let failed = 0;
    onProgress(0, ids.length);
    for (const id of ids) {
      try {
        await this.cacheCover(id);
        saved++;
      } catch {
        failed++;
      }
      onProgress(saved + failed, ids.length);
    }
    return { saved, failed };
  }

  exportJson(): string {
    return JSON.stringify(this._books(), null, 2);
  }

  /**
   * Adds the books from a JSON export to the shelf. Books already present
   * (same title and author, case-insensitive) are skipped by the server, so re-importing is safe.
   */
  async importJson(json: string): Promise<{ added: number; skipped: number }> {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) throw new Error(this.t.importNotAList);
    const valid = parsed.filter((raw) => raw && typeof raw.title === 'string' && raw.title.trim());
    await this.writes; // let earlier changes reach the server first
    try {
      const { added, skipped } = await this.api.import(valid);
      this._books.update((list) => [...list, ...added]);
      return { added: added.length, skipped };
    } catch (e) {
      throw new Error(describeError(e, this.t));
    }
  }

  private patch(id: string, fn: (b: Book) => Book): void {
    let changed: Book | undefined;
    this._books.update((list) => list.map((b) => (b.id === id ? (changed = fn(b)) : b)));
    if (changed) {
      const book = changed;
      // Sent with the version known when the call leaves, not when it was queued: an earlier
      // save of the same book still in the queue will have moved it on by then.
      this.save(() => this.api.replace({ ...book, version: this.versionOf(id) ?? book.version }));
    }
  }

  /** Sends a change to the server; failures are reported through `syncError`. */
  private save(call: () => Promise<Book | void>): void {
    this.enqueue(call).then(
      (saved) => {
        if (saved) this.keepVersion(saved);
        this._syncError.set(null);
      },
      (e) => {
        this._syncError.set(describeError(e, this.t));
        // Someone else changed the book: show their version rather than keep a change the server refused.
        if (isVersionConflict(e)) void this.writes.then(() => this.refresh());
      },
    );
  }

  private versionOf(id: string): number | undefined {
    return this._books().find((b) => b.id === id)?.version;
  }

  /** Takes the server's new version, without undoing local changes made since the save left. */
  private keepVersion(saved: Book): void {
    this._books.update((list) => list.map((b) => (b.id === saved.id && b.version !== saved.version ? { ...b, version: saved.version } : b)));
  }

  /** Queues a call to the server so changes arrive in the order they were made. */
  private enqueue<T>(call: () => Promise<T>): Promise<T> {
    this.pendingWrites++;
    const result = this.writes.then(call);
    this.writes = result.catch(() => undefined).finally(() => this.pendingWrites--);
    return result;
  }

  private async init(): Promise<void> {
    // Books saved in this browser before the server existed are sent to it once.
    if (!localStorage.getItem(MIGRATED_KEY)) {
      const local = this._books();
      try {
        if (local.length) await this.api.import(local);
        localStorage.setItem(MIGRATED_KEY, '1');
      } catch (e) {
        this._syncError.set(describeError(e, this.t));
        return;
      }
    }
    await this.refresh();
  }

  private readCache(): Book[] {
    let books: Book[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) books = JSON.parse(raw);
    } catch {
      /* ignore corrupt storage */
    }
    if (!localStorage.getItem(SAMPLES_REMOVED_KEY)) {
      books = books.filter((b) => !SAMPLE_SIGNATURES.has(signature(b)));
      localStorage.setItem(SAMPLES_REMOVED_KEY, '1');
    }
    return books;
  }
}

/**
 * Sample books that earlier versions put on a fresh shelf (English and French variants).
 * Matched on title + shelf location so real books with the same title are left alone.
 */
const SAMPLES_REMOVED_KEY = 'bookshelf.samplesRemoved';
const signature = (b: Pick<Book, 'title' | 'location'>) => `${b.title}|${b.location ?? ''}`;
const SAMPLE_SIGNATURES = new Set([
  'The Left Hand of Darkness|Shelf 1, row A',
  'Dune|Shelf 1, row A',
  'Les Misérables|Shelf 2, row C',
  'Sapiens|Shelf 3, row B',
  'The Name of the Wind|Shelf 1, row B',
  'Thinking, Fast and Slow|Shelf 3, row A',
  'La Main gauche de la nuit|Étagère 1, rang A',
  'Dune|Étagère 1, rang A',
  'Les Misérables|Étagère 2, rang C',
  'Sapiens|Étagère 3, rang B',
  'Le Nom du vent|Étagère 1, rang B',
  'Système 1 / Système 2|Étagère 3, rang A',
]);
