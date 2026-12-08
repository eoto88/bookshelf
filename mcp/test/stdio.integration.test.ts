import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { data, startApi } from './helpers.ts';

const entry = fileURLToPath(new URL('../src/stdio.ts', import.meta.url));

/**
 * End to end, as Claude Desktop or Claude Code run it: the real server process over stdio,
 * talking to the real REST API, which writes a real file.
 */
describe('stdio server (integration)', () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  let client: Client;
  let stderr = '';

  before(async () => {
    api = await startApi();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: { PATH: process.env['PATH'] ?? '', BOOKSHELF_API_URL: api.url },
      stderr: 'pipe',
    });
    transport.stderr!.on('data', (chunk) => (stderr += chunk));
    client = new Client({ name: 'integration-test', version: '1.0.0' });
    await client.connect(transport);
  });
  after(async () => {
    await client.close();
    await api.close();
  });

  it('introduces itself and lists its tools and resources', async () => {
    assert.equal(client.getServerVersion()?.name, 'bookshelf');
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ['add_book', 'add_note_or_rating', 'get_book', 'list_books', 'reading_stats', 'recommend_from_library', 'search_books', 'update_reading_status']);
    assert.equal((await client.listResources()).resources.length, 2);
  });

  it('runs a whole conversation: find, preview, confirm, check the file', async () => {
    const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as CallToolResult;
    const [found] = data(await call('search_books', { title: 'fondation' })).books;
    const preview = data(await call('update_reading_status', { id: found.id, status: 'reading' }));
    assert.equal(preview.status, 'preview');
    const done = data(await call('update_reading_status', { id: found.id, status: 'reading', confirm: true, confirmationToken: preview.confirmationToken }));
    assert.equal(done.written, true);

    const onDisk = JSON.parse(await readFile(join(api.dir, 'books.json'), 'utf8'));
    assert.equal(onDisk.find((b: { id: string }) => b.id === 'fondation').reading.status, 'reading');
  });

  it('keeps stdout for the protocol and logs each call to stderr', () => {
    assert.match(stderr, /\[bookshelf-mcp\] ready: API http:\/\/127\.0\.0\.1:\d+, writes allowed with confirmation/);
    const entries = stderr.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    assert.deepEqual(entries.map((e) => e.tool), ['search_books', 'update_reading_status', 'update_reading_status']);
    assert.ok(entries.every((e) => e.outcome === 'ok'));
  });
});

describe('stdio server configuration', () => {
  it('starts read-only when BOOKSHELF_MCP_READONLY=true', async () => {
    const client = new Client({ name: 'integration-test', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [entry], env: { PATH: process.env['PATH'] ?? '', BOOKSHELF_MCP_READONLY: 'true' }, stderr: 'ignore' }),
    );
    try {
      const tools = (await client.listTools()).tools;
      assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
      assert.equal(tools.length, 5);
    } finally {
      await client.close();
    }
  });

  it('refuses to start with an invalid setting', async () => {
    const { spawnSync } = await import('node:child_process');
    const run = spawnSync(process.execPath, [entry], { env: { PATH: process.env['PATH'] ?? '', BOOKSHELF_MCP_READONLY: 'peut-être' }, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /configuration error: BOOKSHELF_MCP_READONLY must be true or false/);
    assert.equal(run.stdout, '');
  });
});
