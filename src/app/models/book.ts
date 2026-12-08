export interface Loan {
  friend: string;
  contact?: string;
  borrowedOn: string; // ISO date
  dueDate?: string; // ISO date
  notes?: string;
}

export interface PastLoan extends Loan {
  returnedOn: string; // ISO date
}

/** Where the owner is with a book. A book without a status has simply not been sorted yet. */
export const READING_STATUSES = ['to-read', 'reading', 'read'] as const;
export type ReadingStatus = (typeof READING_STATUSES)[number];

export const MIN_RATING = 1;
export const MAX_RATING = 5;

export interface Reading {
  status?: ReadingStatus;
  startedOn?: string; // ISO date
  finishedOn?: string; // ISO date
  /** Whole number from MIN_RATING to MAX_RATING. */
  rating?: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  isbn?: string;
  publisher?: string;
  coverUrl?: string;
  /** Where a cover saved on the server was downloaded from. */
  coverSource?: string;
  /** Width in pixels of the cover saved on the server; missing for covers saved before it was measured. */
  coverWidth?: number;
  genre?: string;
  year?: number;
  location?: string; // e.g. "Shelf 3, row B"
  notes?: string;
  addedOn: string;
  loan?: Loan;
  history: PastLoan[];
  reading?: Reading;
  /**
   * Set by the server: 1 when the book is created, then +1 on every change. A save that sends
   * the version it started from (If-Match) is refused if someone changed the book in between.
   */
  version?: number;
}

export type BookDraft = Omit<Book, 'id' | 'addedOn' | 'loan' | 'history' | 'version'>;

/** Lower case, without accents: "Été" is found by typing "ete". Used by every search, in the app and on the server. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function isOverdue(book: Book, today = new Date()): boolean {
  if (!book.loan?.dueDate) return false;
  const due = new Date(book.loan.dueDate);
  due.setHours(23, 59, 59, 999);
  return due < today;
}

/** Unique id that also works outside secure contexts (plain http on the LAN), where crypto.randomUUID is unavailable. */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
