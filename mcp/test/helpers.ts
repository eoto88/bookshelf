import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createHandler } from '../../server/app.ts';
import { CoverStore } from '../../server/covers.ts';
import { BookDb } from '../../server/db.ts';
import type { Book } from '../../src/app/models/book.ts';
import { type AuditEntry, withAudit } from '../src/audit.ts';
import { HttpBackend } from '../src/backend.ts';
import { createServer as createMcpServer } from '../src/server.ts';

const day = (d: string) => `${d}T12:00:00.000Z`;
const base = { addedOn: day('2026-01-01'), history: [] };

/** A small library covering every case: each status, ratings, a loan, accents, a missing genre. */
export const FIXTURE: Book[] = [
  { ...base, id: 'vide', title: 'Le Vide', author: 'Patrick Senécal', genre: 'Thriller', year: 2007, reading: { status: 'read', finishedOn: day('2025-03-10'), rating: 5 } },
  { ...base, id: 'aliss', title: 'Aliss', author: 'Patrick Senécal', genre: 'Fantastique', year: 2000, reading: { status: 'to-read' } },
  { ...base, id: 'sept', title: 'Sept jours du talion', author: 'Patrick Senécal', genre: 'Thriller', reading: { status: 'to-read' } },
  { ...base, id: 'dune', title: 'Dune', author: 'Frank Herbert', genre: 'Science-fiction', year: 1965, reading: { status: 'read', finishedOn: day('2026-02-01'), rating: 4 } },
  { ...base, id: 'fondation', title: 'Fondation', author: 'Isaac Asimov', genre: 'Science-fiction', year: 1951 },
  { ...base, id: 'etranger', title: "L'Étranger", author: 'Albert Camus', genre: 'Roman', year: 1942, reading: { status: 'read', finishedOn: day('2026-05-05'), rating: 2 }, notes: 'Relu pour le club.' },
  { ...base, id: 'peste', title: 'La Peste', author: 'Albert Camus', genre: 'Roman', reading: { status: 'reading', startedOn: day('2026-11-20') } },
  {
    ...base,
    id: 'prince',
    title: 'Le Petit Prince',
    author: 'Antoine de Saint-Exupéry',
    genre: 'Jeunesse',
    loan: { friend: 'Alex', contact: 'alex@example.com', borrowedOn: day('2026-10-01'), dueDate: '2026-11-01' },
  },
  { ...base, id: 'sans-genre', title: 'Carnet sans genre', author: '' },
];

export interface Harness {
  client: Client;
  audit: AuditEntry[];
  /** Books as the API has them now. */
  books(): Promise<Book[]>;
  call(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

/** The real REST API on a free port, over a temporary copy of FIXTURE. */
export async function startApi(books: Book[] = FIXTURE): Promise<{ url: string; dir: string; close(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'bookshelf-mcp-'));
  const file = join(dir, 'books.json');
  await writeFile(file, JSON.stringify(books));
  const api: Server = createServer(createHandler(await BookDb.open(file), await CoverStore.open(join(dir, 'covers'))));
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    dir,
    async close() {
      await new Promise((r) => api.close(r));
      await rm(dir, { recursive: true });
    },
  };
}

/** API + MCP server + MCP client, connected in memory. */
export async function startHarness(options: { canWrite?: boolean; books?: Book[]; secret?: Buffer; now?: () => number } = {}): Promise<Harness> {
  const api = await startApi(options.books);
  const backend = new HttpBackend(api.url);
  const server = createMcpServer({
    backend,
    policy: { canWrite: options.canWrite ?? true },
    secret: options.secret ?? Buffer.alloc(32, 7),
    confirmationTtlMs: 60_000,
    ...(options.now && { now: options.now }),
  });
  const audit: AuditEntry[] = [];
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(withAudit(serverSide, (e) => audit.push(e)));
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  return {
    client,
    audit,
    books: () => backend.list(),
    call: async (name, args = {}) => (await client.callTool({ name, arguments: args })) as CallToolResult,
    async close() {
      await client.close();
      await api.close();
    },
  };
}

/** structuredContent of a successful call; fails the test with the error text otherwise. */
export function data<T = any>(result: CallToolResult): T {
  if (result.isError) throw new Error(`Tool error: ${errorText(result)}`);
  return result.structuredContent as T;
}

export function errorText(result: CallToolResult): string {
  return result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
}
