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

/** A reading status, or "unset" to remove it. */
export type StatusChoice = ReadingStatus | 'unset';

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

/** A local calendar day as YYYY-MM-DD (not UTC: at 22:00 in Montréal it is still today). */
export function localDay(date: Date = new Date()): string {
  return date.toLocaleDateString('en-CA');
}

/**
 * A stored day ("2026-12-08", or a full ISO date) as a local Date at midnight.
 * `new Date("2026-12-08")` would be UTC midnight, the day before in the Americas.
 */
export function dayToDate(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

/**
 * The reading part after a status change, with the same rules everywhere (app and MCP server):
 * starting a book records today as its start (and drops an earlier finish: it is a re-read),
 * finishing it records today as its finish, unless dates are given. "unset" only removes the
 * status. Returns undefined when nothing is left.
 */
export function withStatus(
  previous: Reading | undefined,
  change: { status: StatusChoice; startedOn?: string | undefined; finishedOn?: string | undefined },
  today: string,
): Reading | undefined {
  const next: Reading = { ...previous };
  if (change.status === 'unset') delete next.status;
  else next.status = change.status;

  const startsAgain = change.status === 'reading' && previous?.status !== 'reading';
  if (change.startedOn) next.startedOn = change.startedOn;
  else if (startsAgain) next.startedOn = today;
  if (startsAgain && !change.finishedOn) delete next.finishedOn;

  if (change.finishedOn) next.finishedOn = change.finishedOn;
  else if (change.status === 'read' && previous?.status !== 'read') next.finishedOn = today;

  return Object.keys(next).length ? next : undefined;
}

export type ReadingDateProblem = 'startInFuture' | 'finishInFuture' | 'finishBeforeStart';

/** What is wrong with a reading's dates, if anything. */
export function readingDateProblem(reading: Reading | undefined, today: string): ReadingDateProblem | undefined {
  const start = reading?.startedOn?.slice(0, 10);
  const finish = reading?.finishedOn?.slice(0, 10);
  if (start && start > today) return 'startInFuture';
  if (finish && finish > today) return 'finishInFuture';
  if (start && finish && finish < start) return 'finishBeforeStart';
  return undefined;
}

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
