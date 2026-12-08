import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createHandler } from './app.ts';
import { CoverStore, imageWidth, largerCoverUrl } from './covers.ts';
import { BookDb } from './db.ts';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
/** Smallest JPEG / PNG headers carrying a size, enough for imageWidth(). */
const jpeg = (width: number, height = 300) =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0]);
const png = (width: number) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, width >> 8, width & 255, 0, 0, 1, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);

/** Stand-in for the internet: URL → response. Unknown URLs fail like an unreachable host. */
const web: Record<string, () => Response> = {
  'https://covers.openlibrary.org/b/id/1-M.jpg': () => new Response(null, { status: 302, headers: { location: 'https://archive.org/download/1-M.jpg' } }),
  'https://archive.org/download/1-M.jpg': () => new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } }),
  'https://books.google.com/books/content?id=2': () => new Response(PNG),
  'https://books.google.com/books/content?id=html': () => new Response('<html>oups</html>'),
  'https://covers.openlibrary.org/b/id/5-M.jpg': () => new Response(jpeg(180)),
  'https://covers.openlibrary.org/b/id/5-L.jpg': () => new Response(jpeg(386)),
  'https://books.google.com/books/content?id=big&printsec=frontcover&img=1&zoom=1': () => new Response(png(128)),
  'https://books.google.com/books/publisher/content/images/frontcover/big?fife=w800-h1200': () => new Response(png(800)),
  'https://books.google.com/books/content?id=none&printsec=frontcover&img=1&zoom=1': () => new Response(jpeg(128)),
  // Google's small "image not available" picture, sent instead of the big cover.
  'https://books.google.com/books/publisher/content/images/frontcover/none?fife=w800-h1200': () => new Response(png(100)),
  'https://books.google.com/books/content?id=evil': () => new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/admin' } }),
};
const googleCalls: string[] = [];
const fakeFetch = (async (input: URL | string) => {
  const href = String(input);
  if (href.startsWith('https://www.googleapis.com/books/v1/volumes')) {
    googleCalls.push(href);
    return new Response(JSON.stringify({ items: [{ volumeInfo: { title: 'Le Vide' } }] }), { headers: { 'content-type': 'application/json' } });
  }
  const reply = web[href];
  if (!reply) throw new TypeError('fetch failed');
  return reply();
}) as unknown as typeof fetch;

describe('API /api/books', () => {
  let dir: string;
  let file: string;
  let server: Server;
  let base: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
  const onDisk = async () => JSON.parse(await readFile(file, 'utf8'));

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bookshelf-'));
    file = join(dir, 'books.json');
    server = createServer(
      createHandler(await BookDb.open(file), await CoverStore.open(join(dir, 'covers'), { fetch: fakeFetch }), {
        googleBooksKey: 'cle-secrete',
        fetch: fakeFetch,
      }),
    );
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    server.close();
    await rm(dir, { recursive: true });
  });

  it('starts with an empty file', async () => {
    assert.deepEqual(await call('GET', '/api/books'), { status: 200, body: [] });
    assert.deepEqual(await onDisk(), []);
  });

  it('creates, reads, replaces and deletes a book, saving each step to the file', async () => {
    const created = await call('POST', '/api/books', { id: 'b1', title: ' Le Vide ', author: 'Patrick Senécal', extra: 'ignoré' });
    assert.equal(created.status, 201);
    assert.equal(created.body.title, 'Le Vide');
    assert.equal(created.body.extra, undefined);
    assert.deepEqual(created.body.history, []);
    assert.equal((await onDisk())[0].id, 'b1');

    assert.equal((await call('GET', '/api/books/b1')).body.author, 'Patrick Senécal');

    const loan = { friend: 'Alex', borrowedOn: '2026-12-01T00:00:00.000Z' };
    const replaced = await call('PUT', '/api/books/b1', { ...created.body, loan });
    assert.equal(replaced.status, 200);
    assert.deepEqual((await onDisk())[0].loan, loan);

    assert.equal((await call('DELETE', '/api/books/b1')).status, 204);
    assert.deepEqual(await onDisk(), []);
    assert.equal((await call('GET', '/api/books/b1')).status, 404);
  });

  it('rejects invalid books and duplicate ids', async () => {
    assert.equal((await call('POST', '/api/books', { author: 'Sans titre' })).status, 400);
    assert.equal((await call('POST', '/api/books', { title: 'X', year: 'deux mille' })).status, 400);
    assert.equal((await call('POST', '/api/books', { title: 'X', loan: { friend: '' } })).status, 400);
    assert.equal((await call('PUT', '/api/books/nope', { title: 'X' })).status, 404);
    await call('POST', '/api/books', { id: 'dup', title: 'Un' });
    assert.equal((await call('POST', '/api/books', { id: 'dup', title: 'Deux' })).status, 409);
    await call('DELETE', '/api/books/dup');
  });

  it('keeps the reading status, dates and rating, and rejects invalid ones', async () => {
    const reading = { status: 'read', startedOn: '2026-01-02', finishedOn: '2026-02-03', rating: 4 };
    const created = await call('POST', '/api/books', { id: 'lu', title: 'Lu', reading: { ...reading, extra: 'ignoré' } });
    assert.equal(created.status, 201);
    assert.deepEqual(created.body.reading, reading);
    assert.deepEqual((await onDisk()).find((b: { id: string }) => b.id === 'lu').reading, reading);

    const cleared = await call('PUT', '/api/books/lu', { ...created.body, reading: { status: null, rating: null } });
    assert.equal(cleared.body.reading, undefined); // nothing left: the book is back to "not set"

    for (const bad of [{ status: 'fini' }, { rating: 6 }, { rating: 3.5 }, { finishedOn: 'hier' }, 'read']) {
      assert.equal((await call('POST', '/api/books', { title: 'X', reading: bad })).status, 400, JSON.stringify(bad));
    }
    assert.deepEqual((await call('POST', '/api/books', { title: 'X', reading: { rating: 0 } })).body.params, { field: 'reading.rating' });
    await call('DELETE', '/api/books/lu');
  });

  it('versions each book and refuses a save based on an old version', async () => {
    const put = (body: unknown, ifMatch?: string) =>
      fetch(base + '/api/books/v1', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(ifMatch !== undefined && { 'If-Match': ifMatch }) },
        body: JSON.stringify(body),
      });
    const created = (await call('POST', '/api/books', { id: 'v1', title: 'Versionné', version: 99 })).body;
    assert.equal(created.version, 1, 'the client cannot choose the version');
    assert.equal((await fetch(base + '/api/books/v1')).headers.get('etag'), '"1"');

    const saved = await put({ ...created, notes: 'un' }, '"1"');
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get('etag'), '"2"');
    assert.equal((await saved.json()).version, 2);

    // Another device still holds version 1: its save would erase "un".
    const stale = await put({ ...created, notes: 'deux' }, '"1"');
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), {
      error: 'The book was changed by someone else in the meantime (it is now at version 2). Reload it and try again',
      code: 'versionConflict',
      params: { version: 2 },
    });
    assert.equal((await call('GET', '/api/books/v1')).body.notes, 'un');

    assert.equal((await put({ ...created, notes: 'trois' }, 'W/"2"')).status, 200, 'weak tags are accepted');
    assert.equal((await put({ ...created, notes: 'quatre' })).status, 200, 'no If-Match: saved as before');
    assert.equal((await put({ ...created, notes: 'cinq' }, '*')).status, 200);
    assert.equal((await put({ ...created }, 'abc')).status, 400);
    assert.equal((await onDisk()).find((b: { id: string }) => b.id === 'v1').version, 5);
    await call('DELETE', '/api/books/v1');
  });

  it('gives version 1 to books saved before versions existed', async () => {
    const old = join(dir, 'old.json');
    await writeFile(old, JSON.stringify([{ id: 'ancien', title: 'Ancien', author: '', addedOn: '2020-01-01', history: [] }]));
    assert.equal((await BookDb.open(old)).get('ancien')!.version, 1);
  });

  it('describes errors with a code the app can translate', async () => {
    assert.deepEqual((await call('POST', '/api/books', { title: 'X', year: 'deux mille' })).body, {
      error: 'Invalid field "year"',
      code: 'invalidField',
      params: { field: 'year' },
    });
    assert.deepEqual((await call('GET', '/api/books/nope')).body, { error: 'Book not found', code: 'bookNotFound' });
  });

  it('imports a list, skipping books already on the shelf', async () => {
    await call('POST', '/api/books', { title: 'Dune', author: 'Frank Herbert' });
    const result = await call('POST', '/api/books/import', [
      { title: 'dune ', author: 'frank herbert' },
      { title: 'Fondation', author: 'Isaac Asimov' },
      { title: 'Fondation', author: 'Isaac Asimov' },
    ]);
    assert.equal(result.status, 200);
    assert.equal(result.body.added.length, 1);
    assert.equal(result.body.skipped, 2);
    assert.equal((await onDisk()).length, 2);
  });

  it('answers unknown routes and methods properly', async () => {
    assert.equal((await call('GET', '/api/authors')).status, 404);
    assert.equal((await call('PATCH', '/api/books')).status, 405);
    const res = await fetch(base + '/api/books', { method: 'POST', body: '{"title":"x"}' });
    assert.equal(res.status, 415);
  });

  it('survives many writes at the same time', async () => {
    await Promise.all(Array.from({ length: 30 }, (_, i) => call('POST', '/api/books', { title: `Tome ${i}` })));
    assert.equal((await onDisk()).length, (await call('GET', '/api/books')).body.length);
  });

  describe('covers', () => {
    const coverFiles = () => readdir(join(dir, 'covers'));

    it('downloads a cover through redirects, keeps it on the server and serves it', async () => {
      const book = (await call('POST', '/api/books', { title: 'Avec couverture' })).body;
      const res = await call('PUT', `/api/books/${book.id}/cover`, { url: 'https://covers.openlibrary.org/b/id/1-M.jpg' });
      assert.equal(res.status, 200);
      assert.match(res.body.coverUrl, /^\/api\/covers\/[\w-]+\.jpg$/);
      assert.equal(res.body.coverSource, 'https://covers.openlibrary.org/b/id/1-M.jpg');
      assert.equal((await onDisk()).find((b: { id: string }) => b.id === book.id).coverUrl, res.body.coverUrl);

      const image = await fetch(base + res.body.coverUrl);
      assert.equal(image.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(new Uint8Array(await image.arrayBuffer()), JPEG);
    });

    it('replaces the old file with a new cover and deletes it with the book', async () => {
      const book = (await call('POST', '/api/books', { title: 'Deux couvertures' })).body;
      const first = (await call('PUT', `/api/books/${book.id}/cover`, { url: 'https://covers.openlibrary.org/b/id/1-M.jpg' })).body;
      const second = (await call('PUT', `/api/books/${book.id}/cover`, { url: 'https://books.google.com/books/content?id=2' })).body;
      assert.match(second.coverUrl, /\.png$/);
      assert.equal((await fetch(base + first.coverUrl)).status, 404);
      const before = (await coverFiles()).length;
      await call('DELETE', `/api/books/${book.id}`);
      assert.equal((await coverFiles()).length, before - 1);
    });

    it('keeps the saved cover when a stale device sends back the original address', async () => {
      const book = (await call('POST', '/api/books', { title: 'Appareil en retard' })).body;
      const saved = (await call('PUT', `/api/books/${book.id}/cover`, { url: 'https://covers.openlibrary.org/b/id/1-M.jpg' })).body;
      const stale = { ...book, coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg', notes: 'modifié ailleurs' };
      const res = (await call('PUT', `/api/books/${book.id}`, stale)).body;
      assert.equal(res.coverUrl, saved.coverUrl);
      assert.equal(res.notes, 'modifié ailleurs');
      assert.equal((await fetch(base + saved.coverUrl)).status, 200);
    });

    it('refuses other sites, redirects to them, and files that are not images', async () => {
      const book = (await call('POST', '/api/books', { title: 'Refus' })).body;
      const put = (url: string) => call('PUT', `/api/books/${book.id}/cover`, { url });
      assert.equal((await put('http://192.168.1.1/cover.jpg')).status, 400);
      assert.equal((await put('file:///etc/passwd')).status, 400);
      assert.equal((await put('https://books.google.com/books/content?id=evil')).status, 400);
      assert.equal((await put('https://books.google.com/books/content?id=html')).status, 422);
      assert.equal((await put('https://books.google.com/books/content?id=absent')).status, 502);
      assert.equal((await call('PUT', '/api/books/nope/cover', { url: 'https://books.google.com/books/content?id=2' })).status, 404);
      assert.equal((await call('GET', '/api/books/' + book.id)).body.coverUrl, undefined);
    });

    it('keeps the widest of the normal and the big version of a cover', async () => {
      const book = (await call('POST', '/api/books', { title: 'Haute qualité' })).body;
      const put = async (url: string) => (await call('PUT', `/api/books/${book.id}/cover`, { url })).body;

      const ol = await put('https://covers.openlibrary.org/b/id/5-M.jpg');
      assert.equal(ol.coverWidth, 386);
      assert.equal(ol.coverSource, 'https://covers.openlibrary.org/b/id/5-M.jpg'); // the address the user chose

      assert.equal((await put('https://books.google.com/books/content?id=big&printsec=frontcover&img=1&zoom=1')).coverWidth, 800);
      assert.equal((await put('https://books.google.com/books/content?id=none&printsec=frontcover&img=1&zoom=1')).coverWidth, 128);
    });

    it('reads image widths and knows the bigger cover addresses', () => {
      assert.equal(imageWidth(jpeg(386)), 386);
      assert.equal(imageWidth(png(800)), 800);
      assert.equal(imageWidth(JPEG), undefined);
      assert.equal(largerCoverUrl('https://covers.openlibrary.org/b/id/9983932-M.jpg'), 'https://covers.openlibrary.org/b/id/9983932-L.jpg');
      assert.equal(
        largerCoverUrl('https://books.google.com/books/content?id=-tSaEAAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api'),
        'https://books.google.com/books/publisher/content/images/frontcover/-tSaEAAAQBAJ?fife=w800-h1200',
      );
      assert.equal(largerCoverUrl('https://archive.org/x.jpg'), undefined);
    });

    it('only serves files from the covers folder', async () => {
      assert.equal((await fetch(base + '/api/covers/..%2Fbooks.json')).status, 404);
      assert.equal((await fetch(base + '/api/covers/nothing.jpg')).status, 404);
    });
  });

  it('forwards Google Books searches with the server key, never showing it', async () => {
    const res = await fetch(base + '/api/lookup/google?q=intitle%3ALe%20Vide&maxResults=8&key=pirate&evil=1');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).items[0].volumeInfo.title, 'Le Vide');
    const sent = new URL(googleCalls.at(-1)!);
    assert.equal(sent.searchParams.get('q'), 'intitle:Le Vide');
    assert.equal(sent.searchParams.get('key'), 'cle-secrete'); // the browser can't choose the key
    assert.equal(sent.searchParams.get('evil'), null);
    assert.equal((await fetch(base + '/api/lookup/google')).status, 400);
  });
});
