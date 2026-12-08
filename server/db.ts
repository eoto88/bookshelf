import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, copyFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Book } from '../src/app/models/book.ts';

export type { Book };

/** Thrown for requests that would break the data (bad input, duplicate id, …). */
export class DbError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const dedupeKey = (b: { title: string; author?: string }) =>
  `${b.title.trim().toLowerCase()}|${(b.author ?? '').trim().toLowerCase()}`;

/**
 * The whole collection lives in memory and is written back to a single JSON file
 * after every change. Writes are queued so they never overlap, and each one goes to
 * a temporary file first, then replaces the real file in one step: a crash mid-write
 * can't leave a half-written database. The previous version is kept as `.bak`.
 */
export class BookDb {
  private books: Book[] = [];
  private queue: Promise<void> = Promise.resolve();
  private readonly file: string;

  private constructor(file: string) {
    this.file = file;
  }

  static async open(file: string): Promise<BookDb> {
    const db = new BookDb(file);
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error(`${file} ne contient pas une liste`);
      db.books = parsed;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      await mkdir(dirname(file), { recursive: true });
      await db.save();
    }
    return db;
  }

  list(): Book[] {
    return this.books;
  }

  get(id: string): Book | undefined {
    return this.books.find((b) => b.id === id);
  }

  async create(input: unknown): Promise<Book> {
    const book = normalize(input);
    if (this.get(book.id)) throw new DbError(409, `Un livre avec l'id ${book.id} existe déjà`);
    this.books.push(book);
    await this.save();
    return book;
  }

  async replace(id: string, input: unknown): Promise<Book> {
    const index = this.books.findIndex((b) => b.id === id);
    if (index < 0) throw new DbError(404, 'Livre introuvable');
    const book = normalize({ ...(input as object), id });
    this.books[index] = book;
    await this.save();
    return book;
  }

  async remove(id: string): Promise<void> {
    const index = this.books.findIndex((b) => b.id === id);
    if (index < 0) throw new DbError(404, 'Livre introuvable');
    this.books.splice(index, 1);
    await this.save();
  }

  /** Adds many books at once, skipping those already present (same id, or same title and author). */
  async import(input: unknown): Promise<{ added: Book[]; skipped: number }> {
    if (!Array.isArray(input)) throw new DbError(400, 'Le corps doit être une liste de livres');
    const ids = new Set(this.books.map((b) => b.id));
    const keys = new Set(this.books.map(dedupeKey));
    const added: Book[] = [];
    let skipped = 0;
    for (const raw of input) {
      const book = normalize(raw);
      if (ids.has(book.id) || keys.has(dedupeKey(book))) {
        skipped++;
        continue;
      }
      ids.add(book.id);
      keys.add(dedupeKey(book));
      added.push(book);
    }
    if (added.length) {
      this.books.push(...added);
      await this.save();
    }
    return { added, skipped };
  }

  private save(): Promise<void> {
    const json = JSON.stringify(this.books, null, 2);
    const run = async () => {
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, json, 'utf8');
      await copyFile(this.file, `${this.file}.bak`).catch(() => undefined);
      await rename(tmp, this.file);
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }
}

const optionalStrings = ['isbn', 'publisher', 'coverUrl', 'coverSource', 'genre', 'location', 'notes'] as const;

/** Checks the shape of a book coming from a client and fills in what the server owns. */
export function normalize(input: unknown): Book {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DbError(400, 'Livre invalide');
  const raw = input as Record<string, unknown>;
  if (typeof raw['title'] !== 'string' || !raw['title'].trim()) throw new DbError(400, 'Le titre est obligatoire');
  if (raw['author'] !== undefined && typeof raw['author'] !== 'string') throw new DbError(400, 'Auteur invalide');
  for (const key of optionalStrings) {
    if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string') throw new DbError(400, `Champ « ${key} » invalide`);
  }
  if (raw['year'] !== undefined && raw['year'] !== null && !Number.isInteger(raw['year'])) throw new DbError(400, 'Année invalide');
  if (raw['coverWidth'] !== undefined && raw['coverWidth'] !== null && !Number.isInteger(raw['coverWidth'])) throw new DbError(400, 'Largeur de couverture invalide');
  if (raw['loan'] !== undefined && raw['loan'] !== null && !isLoan(raw['loan'])) throw new DbError(400, 'Prêt invalide');
  if (raw['history'] !== undefined && (!Array.isArray(raw['history']) || !raw['history'].every(isLoan))) {
    throw new DbError(400, 'Historique invalide');
  }
  const id = typeof raw['id'] === 'string' && raw['id'].trim() ? raw['id'].trim().slice(0, 100) : randomUUID();

  // Rebuild the object field by field so unknown properties never reach the file.
  const book: Book = {
    id,
    title: raw['title'].trim(),
    author: ((raw['author'] as string | undefined) ?? '').trim(),
    addedOn: typeof raw['addedOn'] === 'string' && raw['addedOn'] ? raw['addedOn'] : new Date().toISOString(),
    history: (raw['history'] as Book['history'] | undefined) ?? [],
  };
  for (const key of optionalStrings) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) book[key] = value.trim();
  }
  if (typeof raw['year'] === 'number') book.year = raw['year'];
  if (typeof raw['coverWidth'] === 'number' && raw['coverUrl']) book.coverWidth = raw['coverWidth'];
  if (raw['loan']) book.loan = raw['loan'] as Book['loan'];
  return book;
}

function isLoan(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const loan = value as Record<string, unknown>;
  return typeof loan['friend'] === 'string' && !!loan['friend'].trim() && typeof loan['borrowedOn'] === 'string';
}
