import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { errorText, type Harness, startHarness } from './helpers.ts';

describe('read-only mode', () => {
  let h: Harness;
  before(async () => (h = await startHarness({ canWrite: false })));
  after(() => h.close());

  it('does not list any write tool', async () => {
    const names = (await h.client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['get_book', 'list_books', 'reading_stats', 'recommend_from_library', 'search_books']);
  });

  it('refuses write tools even when called by name', async () => {
    const before = await h.books();
    for (const [tool, args] of [
      ['add_book', { title: 'Intrus' }],
      ['update_reading_status', { id: 'dune', status: 'to-read' }],
      ['add_note_or_rating', { id: 'dune', rating: 1 }],
    ] as const) {
      const res = await h.call(tool, { ...args, confirm: true, confirmationToken: 'x' });
      assert.equal(res.isError, true, tool);
      assert.match(errorText(res), /not found/i);
    }
    assert.deepEqual(await h.books(), before);
  });

  it('tells the model it is read-only', () => {
    assert.match(h.client.getInstructions() ?? '', /read-only mode/);
    assert.doesNotMatch(h.client.getInstructions() ?? '', /confirm: true/);
  });

  it('keeps every read tool working', async () => {
    assert.equal((await h.call('get_book', { id: 'dune' })).isError, undefined);
  });
});
