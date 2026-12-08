import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Book, localDay } from '../models/book';
import { BookApi } from './book-api';
import { BookStore } from './book-store';

const book = (version: number): Book => ({ id: 'b1', title: 'Dune', author: 'Frank Herbert', addedOn: '2026-01-01', history: [], version });

describe('BookStore versions', () => {
  let server: Book;
  let sentVersions: (number | undefined)[];
  let conflict: boolean;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('bookshelf.migratedToServer', '1');
    server = book(1);
    sentVersions = [];
    conflict = false;
    const api: Partial<BookApi> = {
      list: async () => [server],
      replace: async (b: Book) => {
        sentVersions.push(b.version);
        if (conflict) {
          throw new HttpErrorResponse({ status: 409, error: { error: 'changed', code: 'versionConflict', params: { version: 9 } } });
        }
        server = { ...b, version: (b.version ?? 0) + 1 };
        return server;
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: BookApi, useValue: api }] });
    await TestBed.inject(BookStore).ready;
  });

  /** Lets queued saves and their follow-ups run. */
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('sends each save with the version the previous one produced', async () => {
    const store = TestBed.inject(BookStore);
    store.update('b1', { notes: 'un' });
    store.update('b1', { notes: 'deux' }); // queued before the first save came back
    await settle();
    expect(sentVersions).toEqual([1, 2]);
    expect(store.books()[0]).toMatchObject({ notes: 'deux', version: 3 });
  });

  it('reloads the shelf when the book was changed elsewhere', async () => {
    const store = TestBed.inject(BookStore);
    server = { ...book(9), notes: 'changé par Claude' };
    conflict = true;
    store.update('b1', { notes: 'changé ici' });
    await settle();
    expect(store.books()[0]).toMatchObject({ notes: 'changé par Claude', version: 9 });
  });

  it('changes the reading status with the shared date rules, and the rating', async () => {
    const store = TestBed.inject(BookStore);
    store.setReadingStatus('b1', 'reading');
    expect(store.books()[0].reading).toEqual({ status: 'reading', startedOn: localDay() });
    store.rate('b1', 4);
    expect(store.books()[0].reading).toEqual({ status: 'reading', startedOn: localDay(), rating: 4 });
    store.rate('b1', undefined);
    store.setReadingStatus('b1', 'unset');
    expect(store.books()[0].reading).toEqual({ startedOn: localDay() });
    await settle();
    expect(server.reading).toEqual({ startedOn: localDay() });
    expect(sentVersions).toEqual([1, 2, 3, 4]);
  });
});
