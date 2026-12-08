import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { createHandler } from './app.ts';
import { CoverStore } from './covers.ts';
import { BookDb } from './db.ts';

const port = Number(process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? '0.0.0.0';
const dataFile = resolve(process.env['DATA_FILE'] ?? 'data/books.json');
const staticDir = resolve('dist/bookshelf/browser');

const db = await BookDb.open(dataFile);
const covers = await CoverStore.open(join(dirname(dataFile), 'covers'));
const serveApp = existsSync(staticDir);
const server = createServer(createHandler(db, covers, {
  staticDir: serveApp ? staticDir : undefined,
  googleBooksKey: process.env['GOOGLE_BOOKS_API_KEY'] || undefined,
}));

server.listen(port, host, () => {
  console.log(`Library API: http://localhost:${port}/api/books`);
  console.log(`Data: ${dataFile} (${db.list().length} books)`);
  console.log(`Google Books: ${process.env['GOOGLE_BOOKS_API_KEY'] ? 'API key configured' : 'no key (shared anonymous quota)'}`);
  if (serveApp) console.log(`App: http://localhost:${port}/ (production build)`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
