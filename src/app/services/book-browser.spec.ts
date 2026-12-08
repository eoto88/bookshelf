import { TestBed } from '@angular/core/testing';
import { Book } from '../models/book';
import { BookApi } from './book-api';
import { BookBrowser, NO_LOCATION, groupByLocation, matchesFilter, shelfName, sortBooks } from './book-browser';
import { BookStore } from './book-store';

const book = (id: string, title: string, extra: Partial<Book> = {}): Book => ({ id, title, author: '', addedOn: '', history: [], ...extra });

describe('BookBrowser', () => {
  it('finds books without caring about accents or case', () => {
    const b = book('1', 'Été indien', { author: 'Hélène Côté' });
    expect(matchesFilter(b, 'ete', 'all')).toBe(true);
    expect(matchesFilter(b, 'COTE', 'all')).toBe(true);
    expect(matchesFilter(b, 'hiver', 'all')).toBe(false);
    expect(matchesFilter(b, '', 'lent')).toBe(false);
  });

  it('filters and sorts by reading status', () => {
    const books = [
      book('1', 'Aucun'),
      book('2', 'Lu bof', { reading: { status: 'read', rating: 2 } }),
      book('3', 'En cours', { reading: { status: 'reading' } }),
      book('4', 'Lu génial', { reading: { status: 'read', rating: 5 } }),
      book('5', 'À lire', { reading: { status: 'to-read' } }),
    ];
    expect(books.filter((b) => matchesFilter(b, '', 'all', 'read')).map((b) => b.id)).toEqual(['2', '4']);
    expect(books.filter((b) => matchesFilter(b, '', 'all', 'unset')).map((b) => b.id)).toEqual(['1']);
    // Reading first, then to read, then read with the best rated first; never sorted last.
    expect(sortBooks(books, { active: 'reading', direction: 'asc' }).map((b) => b.id)).toEqual(['3', '5', '4', '2', '1']);
  });

  it('keeps shelves in the order they were filled, books without a location last', () => {
    const shelves = groupByLocation([
      book('1', 'A', { location: 'Tablette du haut' }),
      book('2', 'B'),
      book('3', 'C', { location: 'Deuxième tablette' }),
      book('4', 'D', { location: 'Tablette du haut' }),
    ]);
    expect(shelves.map((s) => s.location)).toEqual(['Tablette du haut', 'Deuxième tablette', NO_LOCATION]);
    expect(shelves[0].books.map((b) => b.id)).toEqual(['1', '4']);
  });

  it('puts the spots of a shelf (a pile…) on that shelf, after the books standing there', () => {
    expect(shelfName('Deuxième tablette (pile)')).toBe('Deuxième tablette');
    expect(shelfName(' ')).toBe(NO_LOCATION);
    const shelves = groupByLocation([
      book('p1', 'Pile 1', { location: 'Deuxième tablette (pile)' }),
      book('1', 'A', { location: 'Deuxième tablette' }),
      book('h', 'Haut', { location: 'Tablette du haut' }),
      book('p2', 'Pile 2', { location: 'Deuxième tablette (pile)' }),
      book('2', 'B', { location: 'Deuxième tablette' }),
    ]);
    expect(shelves.map((s) => s.location)).toEqual(['Deuxième tablette', 'Tablette du haut']);
    expect(shelves[0].books.map((b) => b.id)).toEqual(['1', '2', 'p1', 'p2']);
  });

  it('walks through the books in the order of the current view', async () => {
    localStorage.clear();
    const books = [
      book('z', 'Zone', { location: 'Haut' }),
      book('a', 'Alpha', { location: 'Bas' }),
      book('m', 'Milieu', { location: 'Haut' }),
    ];
    TestBed.configureTestingModule({
      providers: [{ provide: BookApi, useValue: { list: async () => books, import: async () => ({ added: [], skipped: 0 }) } }],
    });
    await TestBed.inject(BookStore).ready;
    const browser = TestBed.inject(BookBrowser);

    expect(browser.sequence().map((b) => b.id)).toEqual(['a', 'm', 'z']); // table: by title
    browser.view.set('shelf');
    expect(browser.sequence().map((b) => b.id)).toEqual(['z', 'm', 'a']); // shelves: as placed
    browser.search.set('i');
    expect(browser.sequence().map((b) => b.id)).toEqual(['m']); // "Milieu" only
  });
});
