import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { appConfig } from '../app.config';
import { Book } from '../models/book';
import { BookApi } from '../services/book-api';
import { BookStore } from '../services/book-store';
import { BookViewer } from './book-viewer';
import { APP_LANG } from '../i18n/i18n';

const books: Book[] = [
  { id: 'b', title: 'Bravo', author: 'Auteur B', addedOn: '', history: [] },
  { id: 'a', title: 'Alpha', author: 'Auteur A', addedOn: '', history: [], coverUrl: '/api/covers/a.jpg' },
  { id: 'c', title: 'Charlie', author: 'Auteur C', addedOn: '', history: [{ friend: 'Alex', borrowedOn: '2026-01-01', returnedOn: '2026-02-01' }] },
];

describe('BookViewer', () => {
  let harness: RouterTestingHarness;
  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (selector: string) => el().querySelector(selector)?.textContent?.trim();
  const settle = async () => {
    await new Promise((r) => setTimeout(r));
    await harness.fixture.whenStable();
  };

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        ...appConfig.providers,
        { provide: APP_LANG, useValue: 'fr' },
        {
          provide: BookApi,
          useValue: { list: async () => structuredClone(books), import: async () => ({ added: [], skipped: 0 }), replace: async (b: Book) => b },
        },
      ],
    });
    await TestBed.inject(BookStore).ready;
    harness = await RouterTestingHarness.create();
  });

  it('shows the book from the link, with its generated or real cover', async () => {
    await harness.navigateByUrl('/livre/b', BookViewer);
    expect(text('h1')).toBe('Bravo');
    expect(text('.counter')).toBe('2 / 3'); // Alpha, Bravo, Charlie
    expect(el().querySelector('.made .title')?.textContent).toBe('Bravo');

    await harness.navigateByUrl('/livre/a', BookViewer);
    expect(el().querySelector('app-book-cover img')?.getAttribute('src')).toBe('/api/covers/a.jpg');
  });

  it('goes to the next and previous books with the arrows and the keyboard', async () => {
    await harness.navigateByUrl('/livre/a', BookViewer);
    expect((el().querySelector('.nav.prev') as HTMLButtonElement).disabled).toBe(true);

    (el().querySelector('.nav.next') as HTMLButtonElement).click();
    await settle();
    expect(TestBed.inject(Router).url).toBe('/livre/b');
    expect(text('h1')).toBe('Bravo');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await settle();
    expect(text('h1')).toBe('Charlie');
    expect(text('.past')).toContain('Alex');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await settle();
    expect(text('h1')).toBe('Bravo');
  });

  it('closes with Escape', async () => {
    await harness.navigateByUrl('/livre/a', BookViewer);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('says so when the book does not exist', async () => {
    await harness.navigateByUrl('/livre/inconnu');
    expect(text('.missing p')).toContain('n’est pas (ou plus)');
  });

  it('changes the reading status from its menu and rates with the stars', async () => {
    await harness.navigateByUrl('/livre/a', BookViewer);
    expect(text('.reading-status')).toContain('Non renseigné');

    (el().querySelector('.reading-status') as HTMLButtonElement).click();
    await settle();
    const item = [...document.querySelectorAll<HTMLButtonElement>('.mat-mdc-menu-item')].find((b) => b.textContent?.includes('En cours'))!;
    item.click();
    await settle();
    expect(text('.reading-status')).toContain('En cours');
    expect(text('.reading-dates')).toContain('Commencé le');

    const stars = () => [...el().querySelectorAll<HTMLButtonElement>('.reading .star')];
    stars()[3].click(); // 4 stars
    await settle();
    expect(TestBed.inject(BookStore).books().find((b) => b.id === 'a')?.reading?.rating).toBe(4);
    expect(stars().filter((s) => s.classList.contains('on')).length).toBe(4);
    expect(stars()[3].getAttribute('aria-label')).toBe('Retirer la note');

    stars()[3].click(); // clicking the current rating removes it
    await settle();
    expect(TestBed.inject(BookStore).books().find((b) => b.id === 'a')?.reading?.rating).toBeUndefined();
  });
});
