/**
 * Records the README demo: real calls to the real MCP server (started over stdio, like Claude
 * Desktop does) on a copy of demo/library.json, served by the real API. The answers are only
 * reformatted for the screen; nothing is made up. render.py turns the transcript into a GIF.
 *
 *   node demo/record.ts && python3 demo/render.py      (from mcp/)
 */

import { readFile, writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { startApi } from '../test/helpers.ts';

type Style = 'text' | 'dim' | 'ok' | 'err' | 'accent' | 'warn';
type Line = [Style, string];
interface Step {
  caption: string;
  request: string;
  lines: Line[];
}

const here = new URL('.', import.meta.url);
const api = await startApi(JSON.parse(await readFile(new URL('library.json', here), 'utf8')));
const client = new Client({ name: 'readme-demo', version: '1.0.0' });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../src/stdio.ts', here).pathname],
    env: { PATH: process.env['PATH'] ?? '', BOOKSHELF_API_URL: api.url },
    stderr: 'ignore',
  }),
);

const steps: Step[] = [];
const call = async (caption: string, name: string, args: Record<string, unknown>, show: (r: CallToolResult) => Line[]) => {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const shown = Object.entries(args).map(([k, v]) => `${k}: ${k === 'confirmationToken' ? `"${String(v).slice(0, 12)}…"` : JSON.stringify(v)}`);
  steps.push({ caption, request: `${name} { ${shown.join(', ')} }`, lines: show(result) });
  return result;
};
const sc = (r: CallToolResult): any => r.structuredContent;
const errorOf = (r: CallToolResult): Line[] => [['err', `✗ ${(r.content[0] as { text: string }).text}`]];
const fmtReading = (r: Record<string, any>) =>
  Object.entries(r)
    .map(([k, v]) => `${k}: ${String(v).slice(0, 10)}`)
    .join(', ') || '(none)';

await call('Ask for something to read', 'recommend_from_library', { limit: 3 }, (r) => [
  ['dim', `based on ${sc(r).basedOn} books rated 4★ or more`],
  ...sc(r).recommendations.flatMap((b: any, i: number): Line[] => [
    ['text', `${i + 1}. ${b.title} — ${b.author}  (score ${b.score})`],
    ...b.reasons.slice(0, 2).map((reason: string): Line => ['dim', `     · ${reason}`]),
  ]),
]);

const finish = { id: 'tour-du-monde', status: 'read' };
const preview = await call('Mark a book as read: first, a preview', 'update_reading_status', finish, (r) => [
  ['warn', `preview · nothing written yet · “${sc(r).title}”`],
  ['text', `  before  ${fmtReading(sc(r).before)}`],
  ['accent', `  after   ${fmtReading(sc(r).after)}`],
  ['dim', `  confirmationToken ${String(sc(r).confirmationToken).slice(0, 20)}…  (expires in 5 min)`],
]);

await call('Confirming without the preview’s token is refused', 'update_reading_status', { ...finish, confirm: true }, errorOf);

await call('Once the user approves: confirm with the token', 'update_reading_status', { ...finish, confirm: true, confirmationToken: sc(preview).confirmationToken }, (r) => [
  ['ok', `✓ written · ${sc(r).book.title} → ${sc(r).book.status}, finished ${String(sc(r).book.reading.finishedOn).slice(0, 10)}`],
]);

await call('Reading statistics', 'reading_stats', { top: 3 }, (r) => {
  const s = sc(r);
  return [
    ['text', `${s.totalBooks} books · ${s.byStatus.read} read · ${s.byStatus['to-read']} to read · ${s.byStatus.reading} reading · ${s.lent} lent`],
    ['text', `read per year   ${s.readByYear.map((y: any) => `${y.year}: ${y.count}`).join('   ')}`],
    ['text', `favorite genres ${s.favoriteGenres.map((g: any) => `${g.genre} (${g.averageRating}★)`).join(', ')}`],
    ['text', `average rating  ${s.averageRating}★ over ${s.rated} rated books`],
  ];
});

await client.close();
await api.close();
await writeFile(new URL('transcript.json', here), JSON.stringify(steps, null, 2) + '\n');
console.log(`demo/transcript.json: ${steps.length} calls`);
