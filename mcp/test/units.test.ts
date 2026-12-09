import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { redact } from '../src/audit.ts';
import { BackendError, HttpBackend } from '../src/backend.ts';
import { loadConfig } from '../src/config.ts';
import { ConfirmationTokens, fingerprint } from '../src/confirm.ts';
import { genres, sortBooks } from '../src/library.ts';
import { defineTool, MAX_RESULT_CHARS } from '../src/tool.ts';
import { nextReading } from '../src/tools/write.ts';
import { FIXTURE, startApi } from './helpers.ts';

describe('config', () => {
  it('defaults to the local API with writes allowed', () => {
    const c = loadConfig({});
    assert.equal(c.apiUrl, 'http://localhost:3000');
    assert.equal(c.readOnly, false);
    assert.equal(c.secret.length, 32);
  });

  it('reads BOOKSHELF_MCP_READONLY strictly', () => {
    assert.equal(loadConfig({ BOOKSHELF_MCP_READONLY: 'true' }).readOnly, true);
    assert.equal(loadConfig({ BOOKSHELF_MCP_READONLY: '1' }).readOnly, true);
    assert.equal(loadConfig({ BOOKSHELF_MCP_READONLY: 'false' }).readOnly, false);
    // A typo must stop the server, not silently allow writes.
    assert.throws(() => loadConfig({ BOOKSHELF_MCP_READONLY: 'ture' }), /must be true or false/);
  });

  it('rejects a bad API address or a short secret', () => {
    assert.throws(() => loadConfig({ BOOKSHELF_API_URL: 'localhost:3000' }), /http or https|not a valid URL/);
    assert.throws(() => loadConfig({ BOOKSHELF_API_URL: 'file:///etc/passwd' }), /http or https/);
    assert.throws(() => loadConfig({ BOOKSHELF_MCP_SECRET: 'court' }), /at least 32/);
    assert.equal(loadConfig({ BOOKSHELF_API_URL: 'http://nas:3000/' }).apiUrl, 'http://nas:3000');
  });

  it('only sends the API token over https or to this machine', () => {
    assert.equal(loadConfig({ BOOKSHELF_API_TOKEN: 'abc' }).apiToken, 'abc');
    assert.equal(loadConfig({ BOOKSHELF_API_URL: 'https://books.example.com', BOOKSHELF_API_TOKEN: 'abc' }).apiToken, 'abc');
    assert.throws(() => loadConfig({ BOOKSHELF_API_URL: 'http://nas:3000', BOOKSHELF_API_TOKEN: 'abc' }), /only sent over https/);
    assert.equal(loadConfig({}).apiToken, undefined);
  });
});

describe('confirmation tokens', () => {
  const secret = Buffer.alloc(32, 1);
  let now = 1_800_000_000_000;
  const tokens = new ConfirmationTokens(secret, 1000, () => now);

  it('accepts the same tool, arguments and state, whatever the key order', () => {
    const { token } = tokens.issue('t', { a: 1, b: 2 }, { x: [1, 2] });
    assert.equal(tokens.check(token, 't', { b: 2, a: 1 }, { x: [1, 2] }), undefined);
  });

  it('refuses any difference, another secret, or a late use', () => {
    const { token } = tokens.issue('t', { a: 1 }, 'state');
    assert.match(tokens.check(token, 't', { a: 2 }, 'state')!, /does not match/);
    assert.match(tokens.check(token, 'u', { a: 1 }, 'state')!, /does not match/);
    assert.match(tokens.check(token, 't', { a: 1 }, 'other')!, /does not match/);
    assert.match(new ConfirmationTokens(Buffer.alloc(32, 2), 1000, () => now).check(token, 't', { a: 1 }, 'state')!, /does not match/);
    now += 1001;
    assert.match(tokens.check(token, 't', { a: 1 }, 'state')!, /expired/);
  });

  it('refuses a token whose expiry was pushed back', () => {
    const { token } = tokens.issue('t', {}, null);
    const [expires, mac] = token.split('.');
    assert.match(tokens.check(`${Number(expires) + 3_600_000}.${mac}`, 't', {}, null)!, /does not match/);
  });

  it('fingerprints ignore key order and undefined values', () => {
    assert.equal(fingerprint({ a: 1, b: undefined, c: { d: 1, e: 2 } }), fingerprint({ c: { e: 2, d: 1 }, a: 1 }));
    assert.notEqual(fingerprint([1, 2]), fingerprint([2, 1]));
  });
});

describe('redact', () => {
  it('replaces personal text by its length and shortens long strings', () => {
    assert.deepEqual(redact({ id: 'b1', note: 'secret', nested: { friend: 'Alex', contact: 'a@b.c' }, query: 'x'.repeat(200) }), {
      id: 'b1',
      note: '[redacted 6 chars]',
      nested: { friend: '[redacted 4 chars]', contact: '[redacted 5 chars]' },
      query: 'x'.repeat(120) + '…',
    });
  });
});

describe('nextReading', () => {
  const today = '2026-12-08';
  it('clears an earlier finish date when a read book is started again', () => {
    assert.deepEqual(nextReading({ status: 'read', startedOn: '2020-01-01', finishedOn: '2020-02-01', rating: 5 }, { status: 'reading' }, today), {
      status: 'reading',
      startedOn: today,
      rating: 5,
    });
  });
  it('returns undefined when nothing is left', () => {
    assert.equal(nextReading({ status: 'to-read' }, { status: 'unset' }, today), undefined);
  });
});

describe('library helpers', () => {
  it('groups genre spellings', () => {
    const books = [{ ...FIXTURE[0]!, genre: 'Polar' }, { ...FIXTURE[1]!, genre: 'polar' }, { ...FIXTURE[2]!, genre: 'Pôlar' }];
    assert.deepEqual(genres(books), [{ genre: 'Polar', count: 3 }]);
  });
  it('sorts titles the Canadian French way, numbers by value', () => {
    const t = (title: string) => ({ ...FIXTURE[0]!, title });
    assert.deepEqual(sortBooks([t('Tome 10'), t('Été'), t('Tome 2'), t('abc')], 'title', 'asc').map((b) => b.title), ['abc', 'Été', 'Tome 2', 'Tome 10']);
  });
});

describe('HttpBackend', () => {
  it('explains how to fix an unreachable API', async () => {
    const backend = new HttpBackend('http://127.0.0.1:9', { timeoutMs: 1000 });
    await assert.rejects(backend.list(), (e: Error) => e instanceof BackendError && /not reachable.*npm run serveur/.test(e.message));
  });
  it('never overwrites a change made since the book was read', async () => {
    const api = await startApi();
    try {
      const backend = new HttpBackend(api.url);
      const read = (await backend.get('dune'))!;
      await backend.replace({ ...read, notes: 'saved first, by the app' });
      await assert.rejects(backend.replace({ ...read, notes: 'from an outdated copy' }), /changed by someone else.*new preview/);
      assert.equal((await backend.get('dune'))!.notes, 'saved first, by the app');
    } finally {
      await api.close();
    }
  });

  it('sends the API token and explains a refusal', async () => {
    const seen: (string | null)[] = [];
    const fake = (async (_: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get('authorization');
      seen.push(auth);
      return auth === 'Bearer right' ? Response.json([]) : Response.json({ code: 'unauthenticated' }, { status: 401 });
    }) as typeof fetch;
    assert.deepEqual(await new HttpBackend('http://api', { fetch: fake, token: 'right' }).list(), []);
    await assert.rejects(new HttpBackend('http://api', { fetch: fake, token: 'wrong' }).list(), /refused the API token.*BOOKSHELF_API_TOKEN/);
    await assert.rejects(new HttpBackend('http://api', { fetch: fake }).list(), /requires sign-in.*BOOKSHELF_API_TOKEN/);
    assert.deepEqual(seen, ['Bearer right', 'Bearer wrong', null]);
  });

  it('passes on the API error message', async () => {
    const fake = (async () => Response.json({ error: 'The title is required', code: 'titleRequired' }, { status: 400 })) as typeof fetch;
    await assert.rejects(new HttpBackend('http://api', { fetch: fake }).create({ title: '', author: '' }), /refused the request \(400: The title is required\)/);
  });
});

describe('defineTool', () => {
  const call = async (handler: () => Promise<{ data: Record<string, unknown> }>) => {
    const server = new McpServer({ name: 't', version: '1' });
    defineTool(server, { name: 't', title: 'T', description: '', input: z.object({}), annotations: {}, handler });
    // Reach the registered callback directly: this tests the wrapper, not the protocol.
    const tool = (server as unknown as { _registeredTools: Record<string, { handler: (a: object) => Promise<unknown> }> })._registeredTools['t']!;
    return (await tool.handler({})) as { isError?: boolean; content: { text: string }[] };
  };

  it('refuses answers over the size limit instead of flooding the context', async () => {
    const res = await call(async () => ({ data: { big: 'x'.repeat(MAX_RESULT_CHARS) } }));
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /too large.*smaller page/);
  });

  it('hides unexpected errors from the model', async () => {
    const original = process.stderr.write;
    process.stderr.write = () => true; // keep the expected stack trace out of the test output
    try {
      const res = await call(async () => {
        throw new TypeError('secret internal detail');
      });
      assert.equal(res.isError, true);
      assert.doesNotMatch(res.content[0]!.text, /secret internal detail/);
    } finally {
      process.stderr.write = original;
    }
  });
});
