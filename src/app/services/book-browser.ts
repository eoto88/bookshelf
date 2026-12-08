import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Sort } from '@angular/material/sort';
import { compareValues } from '../collation';
import { Book, foldText as fold, isOverdue, type StatusChoice } from '../models/book';
import { BookStore } from './book-store';

export type StatusFilter = 'all' | 'available' | 'lent' | 'overdue';
export type ReadingFilter = 'all' | StatusChoice;
export type ViewMode = 'table' | 'shelf';

export interface Shelf {
  location: string;
  books: Book[];
}

const VIEW_KEY = 'bookshelf.view';
export const NO_LOCATION = 'Sans emplacement';

export function matchesFilter(book: Book, query: string, status: StatusFilter, reading: ReadingFilter = 'all'): boolean {
  if (reading !== 'all' && (book.reading?.status ?? 'unset') !== reading) return false;
  const statusOk =
    status === 'all' ||
    (status === 'available' && !book.loan) ||
    (status === 'lent' && !!book.loan) ||
    (status === 'overdue' && isOverdue(book));
  if (!statusOk) return false;
  const q = fold(query.trim());
  if (!q) return true;
  return [book.title, book.author, book.genre, book.location, book.isbn, book.publisher, book.loan?.friend]
    .some((v) => !!v && fold(v).includes(q));
}

const READING_RANK: Partial<Record<StatusChoice, number>> = { reading: 0, 'to-read': 1, read: 2 };

/** Table order: by the chosen column, in Canadian French; empty values always last, ties by title. */
export function sortBooks(books: Book[], sort: Sort): Book[] {
  const direction = sort.direction === 'asc' ? 1 : sort.direction === 'desc' ? -1 : 0;
  if (!sort.active || !direction) return books;
  const value = (book: Book): string | number | undefined => {
    switch (sort.active) {
      case 'status': return book.loan ? (isOverdue(book) ? 2 : 1) : 0;
      case 'title': return book.title;
      case 'author': return book.author;
      case 'genre': return book.genre;
      case 'location': return book.location;
      // Books being read first, then to read, then read (best rated first); books never sorted last.
      case 'reading': {
        const rank = READING_RANK[book.reading?.status ?? 'unset'];
        return rank === undefined ? undefined : rank * 10 + (5 - (book.reading?.rating ?? 0));
      }
      default: return undefined;
    }
  };
  const blank = (v: unknown) => v === undefined || v === '';
  return [...books].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (blank(va) || blank(vb)) return compareValues(va, vb);
    return direction * compareValues(va, vb) || compareValues(a.title, b.title);
  });
}

/** "Deuxième tablette (pile)" → "Deuxième tablette": a detail in brackets is a spot on the same shelf. */
export function shelfName(location: string | undefined): string {
  return location?.replace(/\s*\([^)]*\)\s*$/, '').trim() || NO_LOCATION;
}

/**
 * Physical order: one shelf per location, in the order the shelves were first filled,
 * and the books in the order they were added (left to right, as read from the photos).
 * Spots on the same shelf ("Deuxième tablette (pile)") join it, after the books standing there.
 */
export function groupByLocation(books: Book[]): Shelf[] {
  const shelves = new Map<string, Book[]>();
  for (const book of books) {
    const name = shelfName(book.location);
    if (!shelves.has(name)) shelves.set(name, []);
    shelves.get(name)!.push(book);
  }
  const list = [...shelves].map(([location, books]) => {
    const spots = [...new Set(books.map((b) => b.location?.trim() || NO_LOCATION))];
    const rank = (b: Book) => {
      const spot = b.location?.trim() || NO_LOCATION;
      return spot === location ? -1 : spots.indexOf(spot);
    };
    return { location, books: books.map((b, i) => ({ b, i })).sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i).map((x) => x.b) };
  });
  // Books without a location go last.
  return [...list.filter((s) => s.location !== NO_LOCATION), ...list.filter((s) => s.location === NO_LOCATION)];
}

/** What the user is browsing: filters, sort and view, shared by the table, the shelves and the book viewer. */
@Injectable({ providedIn: 'root' })
export class BookBrowser {
  private readonly store = inject(BookStore);

  readonly search = signal('');
  readonly status = signal<StatusFilter>('all');
  readonly reading = signal<ReadingFilter>('all');
  readonly sort = signal<Sort>({ active: 'title', direction: 'asc' });
  readonly view = signal<ViewMode>(readView());

  /** Predicate for the current filters. */
  readonly matches = computed(() => {
    const query = this.search();
    const status = this.status();
    const reading = this.reading();
    return (book: Book) => matchesFilter(book, query, status, reading);
  });

  /** Books shown in the table, filtered and sorted. */
  readonly ordered = computed(() => sortBooks(this.store.books().filter(this.matches()), this.sort()));

  /** Every book, grouped by shelf. */
  readonly shelves = computed(() => groupByLocation(this.store.books()));

  /** The order in which the book viewer goes from one book to the next: the one on screen. */
  readonly sequence = computed(() =>
    this.view() === 'shelf' ? this.shelves().flatMap((s) => s.books).filter(this.matches()) : this.ordered(),
  );

  /** Set by the page: brings a book into view (right table page, scrolled to). */
  revealHandler?: (id: string) => void;

  constructor() {
    effect(() => {
      try {
        localStorage.setItem(VIEW_KEY, this.view());
      } catch {
        /* storage unavailable: the choice just isn't remembered */
      }
    });
  }
}

function readView(): ViewMode {
  try {
    return localStorage.getItem(VIEW_KEY) === 'shelf' ? 'shelf' : 'table';
  } catch {
    return 'table';
  }
}
