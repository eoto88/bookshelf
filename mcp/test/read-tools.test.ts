import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { data, errorText, FIXTURE, type Harness, startHarness } from './helpers.ts';

describe('read tools', () => {
  let h: Harness;
  before(async () => (h = await startHarness()));
  after(() => h.close());

  it('marks every read tool readOnly, non-destructive and closed-world', async () => {
    const { tools } = await h.client.listTools();
    for (const name of ['search_books', 'get_book', 'list_books', 'reading_stats', 'recommend_from_library']) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, name);
      assert.equal(tool.annotations?.readOnlyHint, true, name);
      assert.equal(tool.annotations?.destructiveHint, false, name);
      assert.equal(tool.annotations?.openWorldHint, false, name);
      assert.ok(tool.outputSchema, `${name} publishes its output schema`);
      assert.equal(tool.inputSchema['additionalProperties'], false, `${name} rejects unknown arguments`);
    }
  });

  describe('search_books', () => {
    it('ignores case and accents', async () => {
      const page = data(await h.call('search_books', { author: 'SENECAL' }));
      assert.deepEqual(page.books.map((b: { id: string }) => b.id), ['aliss', 'vide', 'sept']);
      assert.equal(data(await h.call('search_books', { query: 'etranger' })).books[0].id, 'etranger');
    });

    it('combines criteria: genre, status, rating, loans', async () => {
      assert.deepEqual(data(await h.call('search_books', { genre: 'thriller', status: 'to-read' })).books.map((b: { id: string }) => b.id), ['sept']);
      assert.deepEqual(data(await h.call('search_books', { minRating: 4 })).books.map((b: { id: string }) => b.id), ['dune', 'vide']);
      assert.deepEqual(data(await h.call('search_books', { lent: true })).books.map((b: { id: string }) => b.id), ['prince']);
      assert.equal(data(await h.call('search_books', { status: 'unset' })).total, 3);
    });

    it('returns short summaries only', async () => {
      const [book] = data(await h.call('search_books', { lent: true })).books;
      assert.deepEqual(book, { id: 'prince', title: 'Le Petit Prince', author: 'Antoine de Saint-Exupéry', genre: 'Jeunesse', status: 'unset', lent: true });
    });

    it('answers an empty result without error', async () => {
      assert.deepEqual(data(await h.call('search_books', { title: 'Introuvable' })), { total: 0, page: 1, pageSize: 20, totalPages: 1, returned: 0, books: [] });
    });

    it('asks for at least one criterion', async () => {
      const res = await h.call('search_books', {});
      assert.equal(res.isError, true);
      assert.match(errorText(res), /at least one search criterion/);
    });

    it('rejects invalid input with a message the model can act on', async () => {
      const cases: [Record<string, unknown>, RegExp][] = [
        [{ status: 'finished' }, /status must be one of: to-read, reading, read, unset/],
        [{ minRating: 9 }, /rating must be at most 5/],
        [{ query: 'x', pageSize: 500 }, /pageSize is limited to 50/],
        [{ query: '   ' }, /query must not be empty/],
        [{ titel: 'Dune' }, /titel/], // a typo is an error, not a silently ignored filter
      ];
      for (const [args, message] of cases) {
        const res = await h.call('search_books', args);
        assert.equal(res.isError, true, JSON.stringify(args));
        assert.match(errorText(res), message);
      }
    });
  });

  describe('get_book', () => {
    it('returns details, without the borrower contact', async () => {
      const book = data(await h.call('get_book', { id: 'prince' }));
      assert.equal(book.loan.friend, 'Alex');
      assert.equal(book.loan.overdue, true);
      assert.equal(book.loan.contact, undefined);
      assert.equal(book.pastLoans, 0);
      assert.equal(data(await h.call('get_book', { id: 'etranger' })).notes, 'Relu pour le club.');
    });

    it('explains how to recover from an unknown id', async () => {
      const res = await h.call('get_book', { id: 'nope' });
      assert.equal(res.isError, true);
      assert.match(errorText(res), /No book has the id "nope". Use search_books/);
    });

    it('rejects a missing id', async () => {
      assert.equal((await h.call('get_book', {})).isError, true);
    });
  });

  describe('list_books', () => {
    it('pages through the library', async () => {
      const first = data(await h.call('list_books', { pageSize: 4 }));
      assert.equal(first.total, FIXTURE.length);
      assert.equal(first.totalPages, 3);
      assert.equal(first.returned, 4);
      assert.equal(first.nextPage, 2);
      const last = data(await h.call('list_books', { pageSize: 4, page: 3 }));
      assert.equal(last.returned, 1);
      assert.equal(last.nextPage, undefined);
      assert.equal(data(await h.call('list_books', { page: 99 })).returned, 0);
    });

    it('filters by reading status or loan', async () => {
      const ids = async (filter: string) => data(await h.call('list_books', { filter })).books.map((b: { id: string }) => b.id);
      assert.deepEqual(await ids('read'), ['dune', 'etranger', 'vide']);
      assert.deepEqual(await ids('reading'), ['peste']);
      assert.deepEqual(await ids('to-read'), ['aliss', 'sept']);
      assert.deepEqual(await ids('lent'), ['prince']);
    });

    it('sorts, with missing values last', async () => {
      const page = data(await h.call('list_books', { sort: 'rating', order: 'desc', pageSize: 4 }));
      assert.deepEqual(page.books.map((b: { id: string }) => b.id), ['vide', 'dune', 'etranger', 'aliss']);
    });
  });

  it('reading_stats counts statuses, years and favorites', async () => {
    const stats = data(await h.call('reading_stats'));
    assert.equal(stats.totalBooks, FIXTURE.length);
    assert.deepEqual(stats.byStatus, { 'to-read': 2, reading: 1, read: 3, unset: 3 });
    assert.deepEqual(stats.readByYear, [{ year: 2026, count: 2 }, { year: 2025, count: 1 }]);
    assert.equal(stats.favoriteGenres[0].genre, 'Thriller');
    assert.equal(stats.favoriteAuthors[0].author, 'Patrick Senécal');
    assert.equal(stats.averageRating, 3.7);
    assert.equal(stats.overdue, 1);
  });

  describe('recommend_from_library', () => {
    it('suggests unread books by liked authors and genres, with reasons', async () => {
      const rec = data(await h.call('recommend_from_library'));
      assert.equal(rec.basedOn, 2); // Le Vide (5★) and Dune (4★); L'Étranger (2★) is not "liked"
      assert.deepEqual(rec.recommendations.map((r: { id: string }) => r.id), ['sept', 'aliss', 'fondation']);
      assert.match(rec.recommendations[0].reasons.join(' '), /Patrick Senécal.*Le Vide \(5★\)/);
      assert.ok(!rec.recommendations.some((r: { id: string }) => ['peste', 'etranger'].includes(r.id)), 'never suggests books read or in progress');
    });

    it('can restrict to to-read books or a genre', async () => {
      assert.deepEqual(data(await h.call('recommend_from_library', { includeUnset: false })).recommendations.map((r: { id: string }) => r.id), ['sept', 'aliss']);
      assert.deepEqual(data(await h.call('recommend_from_library', { genre: 'science' })).recommendations.map((r: { id: string }) => r.id), ['fondation']);
    });
  });

  it('serves genres and statuses as resources', async () => {
    const { resources } = await h.client.listResources();
    assert.deepEqual(resources.map((r) => r.uri).sort(), ['bookshelf://genres', 'bookshelf://statuses']);
    const genres = JSON.parse(((await h.client.readResource({ uri: 'bookshelf://genres' })).contents[0] as { text: string }).text);
    assert.deepEqual(genres.slice(0, 3), [{ genre: 'Roman', count: 2 }, { genre: 'Science-fiction', count: 2 }, { genre: 'Thriller', count: 2 }]); // ties in alphabetical order
    const statuses = JSON.parse(((await h.client.readResource({ uri: 'bookshelf://statuses' })).contents[0] as { text: string }).text);
    assert.deepEqual(statuses.readingStatuses.map((s: { value: string }) => s.value), ['to-read', 'reading', 'read', 'unset']);
  });
});
