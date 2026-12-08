import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { appConfig } from './app.config';
import { Book } from './models/book';
import { BookApi } from './services/book-api';
import { BookStore } from './services/book-store';
import { BookBrowser } from './services/book-browser';
import { APP_LANG, Lang } from './i18n/i18n';

/** In-memory stand-in for the Node.js API, with the same duplicate rules as the server. */
class FakeApi {
  books: Book[] = [];
  imports: unknown[][] = [];
  key = (b: { title: string; author?: string }) => `${b.title.trim().toLowerCase()}|${(b.author ?? '').trim().toLowerCase()}`;

  async list() { return structuredClone(this.books); }
  async create(b: Book) { this.books.push(structuredClone(b)); return b; }
  async replace(b: Book) { this.books = this.books.map((x) => (x.id === b.id ? structuredClone(b) : x)); return b; }
  async remove(id: string) { this.books = this.books.filter((b) => b.id !== id); }
  failingCovers = new Set<string>();
  async cacheCover(id: string, url: string) {
    if (this.failingCovers.has(url)) throw new Error('books.google.com a répondu 404');
    const book = { ...this.books.find((b) => b.id === id)!, coverUrl: `/api/covers/${id}.jpg`, coverSource: url, coverWidth: 800 };
    await this.replace(book);
    return structuredClone(book);
  }
  async import(list: Book[]) {
    this.imports.push(list);
    const added: Book[] = [];
    let skipped = 0;
    for (const raw of list) {
      if (this.books.some((b) => this.key(b) === this.key(raw))) { skipped++; continue; }
      const book = { ...raw, author: raw.author ?? '', id: raw.id ?? crypto.randomUUID(), addedOn: raw.addedOn ?? '', history: raw.history ?? [] };
      this.books.push(book);
      added.push(book);
    }
    return { added, skipped };
  }
}

describe('App', () => {
  let api: FakeApi;

  const setup = (lang: Lang = 'fr') => {
    api = new FakeApi();
    TestBed.configureTestingModule({
      imports: [App],
      providers: [...appConfig.providers, { provide: BookApi, useValue: api }, { provide: APP_LANG, useValue: lang }],
    });
  };
  /** Waits until every queued save has reached the (fake) server. */
  const flush = () => new Promise((r) => setTimeout(r));

  beforeEach(() => {
    localStorage.clear();
    setup();
  });

  it('starts with an empty shelf', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.brand')?.textContent).toContain('Ma bibliothèque');
    expect(el.querySelectorAll('tr.mat-mdc-row:not(.mat-mdc-no-data-row)').length).toBe(0);
    expect(el.querySelector('.empty')?.textContent).toContain('Votre bibliothèque est vide');
  });

  it('speaks English when asked to', async () => {
    TestBed.resetTestingModule();
    setup('en');
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.brand')?.textContent).toContain('My Library');
    expect(el.querySelector('.empty')?.textContent).toContain('Your library is empty');
    expect(document.documentElement.lang).toBe('en');
  });

  it('loads the books saved on the server', async () => {
    api.books = [{ id: 's1', title: 'Le Vide', author: 'Patrick Senécal', addedOn: '', history: [] }];
    const store = TestBed.inject(BookStore);
    await store.ready;
    expect(store.books().map((b) => b.title)).toEqual(['Le Vide']);
  });

  it('lends and returns a book, keeping history, and saves each change', async () => {
    const store = TestBed.inject(BookStore);
    await store.ready;
    const book = store.add({ title: 'Test', author: 'Me' });
    store.lend(book.id, { friend: 'Alex', borrowedOn: new Date().toISOString() });
    expect(store.books().find((b) => b.id === book.id)?.loan?.friend).toBe('Alex');
    store.returnBook(book.id);
    const after = store.books().find((b) => b.id === book.id)!;
    expect(after.loan).toBeUndefined();
    expect(after.history[0].friend).toBe('Alex');

    await flush();
    expect(api.books[0].loan).toBeUndefined();
    expect(api.books[0].history[0].friend).toBe('Alex');
  });

  it('imports books by adding them and skipping duplicates', async () => {
    const store = TestBed.inject(BookStore);
    await store.ready;
    const result = await store.importJson(
      JSON.stringify([
        { title: 'Dune', author: 'Frank Herbert' },
        { title: 'dune ', author: 'frank herbert' }, // duplicate of the line above
        { title: 'Black Hat Python', author: 'Justin Seitz, Tim Arnold' },
        { author: 'No title, ignored' },
      ]),
    );
    expect(result).toEqual({ added: 2, skipped: 1 });
    expect(store.books().length).toBe(2);
    expect(api.books.length).toBe(2);
  });

  it('sends the books kept in the browser to the server once, without the old samples', async () => {
    localStorage.setItem(
      'bookshelf.books.v1',
      JSON.stringify([
        { id: '1', title: 'Dune', author: 'Frank Herbert', location: 'Étagère 1, rang A', addedOn: '', history: [] },
        { id: '2', title: 'Dune', author: 'Frank Herbert', location: 'Tablette du haut', addedOn: '', history: [] },
      ]),
    );
    TestBed.resetTestingModule();
    setup();
    let store = TestBed.inject(BookStore);
    await store.ready;
    expect(api.books.map((b) => b.id)).toEqual(['2']);
    expect(store.books().map((b) => b.id)).toEqual(['2']);

    // Next start: nothing is sent again.
    const server = api.books;
    TestBed.resetTestingModule();
    setup();
    api.books = server;
    store = TestBed.inject(BookStore);
    await store.ready;
    expect(api.imports.length).toBe(0);
  });

  it('reports a failed save', async () => {
    const store = TestBed.inject(BookStore);
    await store.ready;
    api.create = () => Promise.reject(new Error('serveur injoignable'));
    store.add({ title: 'Perdu', author: '' });
    await flush();
    expect(store.syncError()).toBe('serveur injoignable');
  });

  it('saves external covers on the server, keeping the ones that fail', async () => {
    const store = TestBed.inject(BookStore);
    await store.ready;
    const a = store.add({ title: 'A', author: '', coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg' });
    const b = store.add({ title: 'B', author: '', coverUrl: 'https://books.google.com/x' });
    store.add({ title: 'C', author: '' });
    // Saved before covers were measured: fetched again in high quality.
    const old = store.add({ title: 'D', author: '', coverUrl: '/api/covers/d.jpg', coverSource: 'https://covers.openlibrary.org/b/id/4-M.jpg' });
    api.failingCovers.add('https://books.google.com/x');
    expect(store.coversToFetch().length).toBe(3);

    const steps: number[] = [];
    const result = await store.cacheAllCovers((done) => steps.push(done));
    expect(result).toEqual({ saved: 2, failed: 1 });
    expect(steps).toEqual([0, 1, 2, 3]);
    expect(store.books().find((x) => x.id === old.id)?.coverWidth).toBe(800);
    expect(store.books().find((x) => x.id === a.id)?.coverUrl).toBe(`/api/covers/${a.id}.jpg`);
    expect(store.books().find((x) => x.id === b.id)?.coverUrl).toBe('https://books.google.com/x');
    expect(store.coversToFetch().map((x) => x.id)).toEqual([b.id]);
    expect(store.syncError()).toBeNull();
  });

  it('sorts titles in Canadian French order', async () => {
    api.books = ['Zone', 'Élégie', 'Été', 'Eden', 'Tome 10', 'Tome 2', 'abc'].map((title, i) => ({
      id: String(i), title, author: '', addedOn: '', history: [],
    }));
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(BookStore).ready;
    await fixture.whenStable();
    const titles = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button.link')].map((b) => b.textContent?.trim());
    expect(titles).toEqual(['abc', 'Eden', 'Élégie', 'Été', 'Tome 2', 'Tome 10', 'Zone']);
  });

  it('shows the reading status and rating in the table, and filters by them', async () => {
    api.books = [
      { id: 'r', title: 'En lecture', author: 'A', addedOn: '', history: [], reading: { status: 'reading', startedOn: '2026-12-01' } },
      { id: 'l', title: 'Déjà lu', author: 'B', addedOn: '', history: [], reading: { status: 'read', rating: 4 } },
      { id: 'n', title: 'Jamais trié', author: 'C', addedOn: '', history: [] },
    ];
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const rows = () => [...el.querySelectorAll('tr.mat-mdc-row:not(.mat-mdc-no-data-row)')];
    const row = (title: string) => rows().find((r) => r.textContent?.includes(title))!;

    expect(row('En lecture').querySelector('app-reading-badge')?.textContent).toContain('En cours');
    expect(row('Déjà lu').querySelector('app-rating-stars [role=img]')?.getAttribute('aria-label')).toBe('4 sur 5');
    expect(row('Jamais trié').querySelector('app-reading-badge')?.textContent?.trim()).toBe('');

    TestBed.inject(BookBrowser).reading.set('read');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(rows().map((r) => r.querySelector('.link')?.textContent)).toEqual(['Déjà lu']);
  });
});
