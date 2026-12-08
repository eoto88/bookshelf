import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { data, errorText, type Harness, startHarness } from './helpers.ts';

/** 2026-12-08, 15:00 local time. */
const NOON = new Date(2026, 11, 8, 15).getTime();

describe('write tools', () => {
  let h: Harness;
  let clock: number;
  beforeEach(async () => {
    clock = NOON;
    h = await startHarness({ now: () => clock });
  });
  afterEach(() => h.close());

  /** Preview, then confirm with the token, as a well-behaved client would. */
  const confirmed = async (tool: string, args: Record<string, unknown>) => {
    const preview = data(await h.call(tool, args));
    return h.call(tool, { ...args, confirm: true, confirmationToken: preview.confirmationToken });
  };
  const book = async (id: string) => (await h.books()).find((b) => b.id === id);

  it('declares honest annotations', async () => {
    const { tools } = await h.client.listTools();
    const annotations = (name: string) => tools.find((t) => t.name === name)!.annotations;
    assert.deepEqual(annotations('add_book'), { title: 'Add a book', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    assert.deepEqual(annotations('update_reading_status'), {
      title: 'Update reading status',
      readOnlyHint: false,
      destructiveHint: true, // replaces the previous status
      idempotentHint: true,
      openWorldHint: false,
    });
    assert.deepEqual(annotations('add_note_or_rating'), {
      title: 'Add a note or rating',
      readOnlyHint: false,
      destructiveHint: true, // replaces the previous rating
      idempotentHint: false, // each call appends another note
      openWorldHint: false,
    });
  });

  describe('add_book', () => {
    it('previews without writing, then writes once confirmed', async () => {
      const before = (await h.books()).length;
      const preview = await h.call('add_book', { title: 'Kukum', author: 'Michel Jean', genre: 'Roman', status: 'to-read' });
      const p = data(preview);
      assert.equal(p.status, 'preview');
      assert.equal(p.written, false);
      assert.deepEqual(p.book, { title: 'Kukum', author: 'Michel Jean', genre: 'Roman', reading: { status: 'to-read' } });
      assert.match(errorText(preview), /nothing has been written/);
      assert.equal((await h.books()).length, before, 'the preview wrote nothing');

      const done = data(await h.call('add_book', { title: 'Kukum', author: 'Michel Jean', genre: 'Roman', status: 'to-read', confirm: true, confirmationToken: p.confirmationToken }));
      assert.equal(done.status, 'written');
      assert.equal(done.book.status, 'to-read');
      assert.equal((await h.books()).length, before + 1);
    });

    it('warns about a book already in the library', async () => {
      const p = data(await h.call('add_book', { title: 'DUNE', author: 'frank herbert' }));
      assert.match(p.warning, /already has a book/);
      assert.deepEqual(p.duplicates, [{ id: 'dune', title: 'Dune', author: 'Frank Herbert' }]);
    });

    it('rejects invalid books', async () => {
      for (const [args, message] of [
        [{ author: 'Sans titre' }, /title/],
        [{ title: 'X', rating: 0 }, /rating must be at least 1/],
        [{ title: 'X', isbn: 'abc' }, /isbn must be an ISBN-10 or ISBN-13/],
        [{ title: 'X', status: 'unset' }, /status/],
        [{ title: 'X', year: 3000 }, /year/],
        [{ title: 'X', id: 'forced-id' }, /Unrecognized key: "id"/],
      ] as const) {
        const res = await h.call('add_book', args);
        assert.equal(res.isError, true, JSON.stringify(args));
        assert.match(errorText(res), message);
      }
    });
  });

  describe('confirmation', () => {
    const args = { id: 'aliss', status: 'reading' };

    it('refuses confirm without a token', async () => {
      const res = await h.call('update_reading_status', { ...args, confirm: true });
      assert.equal(res.isError, true);
      assert.match(errorText(res), /needs the confirmationToken of a preview/);
      assert.equal((await book('aliss'))!.reading!.status, 'to-read');
    });

    it('refuses a made-up or malformed token', async () => {
      const fake = `${NOON + 60_000}.${'A'.repeat(43)}`;
      assert.match(errorText(await h.call('update_reading_status', { ...args, confirm: true, confirmationToken: fake })), /does not match/);
      assert.match(errorText(await h.call('update_reading_status', { ...args, confirm: true, confirmationToken: 'oui' })), /malformed/);
    });

    it('refuses a token used with other arguments', async () => {
      const { confirmationToken } = data(await h.call('update_reading_status', args));
      const res = await h.call('update_reading_status', { ...args, status: 'read', confirm: true, confirmationToken });
      assert.match(errorText(res), /does not match these arguments/);
      const other = await h.call('update_reading_status', { id: 'sept', status: 'reading', confirm: true, confirmationToken });
      assert.match(errorText(other), /does not match/);
    });

    it('refuses a token from another tool', async () => {
      const { confirmationToken } = data(await h.call('add_note_or_rating', { id: 'aliss', rating: 3 }));
      const res = await h.call('update_reading_status', { ...args, confirm: true, confirmationToken });
      assert.match(errorText(res), /does not match/);
    });

    it('refuses an expired token', async () => {
      const { confirmationToken } = data(await h.call('update_reading_status', args));
      clock += 61_000;
      assert.match(errorText(await h.call('update_reading_status', { ...args, confirm: true, confirmationToken })), /expired/);
    });

    it('refuses the token when the book changed since the preview', async () => {
      const { confirmationToken } = data(await h.call('update_reading_status', args));
      await confirmed('add_note_or_rating', { id: 'aliss', note: 'Changé entre-temps' });
      assert.match(errorText(await h.call('update_reading_status', { ...args, confirm: true, confirmationToken })), /book changed since the preview/);
    });

    it('cannot replay a token once used', async () => {
      const { confirmationToken } = data(await h.call('add_note_or_rating', { id: 'aliss', note: 'Une fois' }));
      const confirm = { id: 'aliss', note: 'Une fois', confirm: true, confirmationToken };
      assert.equal(data(await h.call('add_note_or_rating', confirm)).written, true);
      assert.equal((await h.call('add_note_or_rating', confirm)).isError, true);
      assert.equal((await book('aliss'))!.notes!.match(/Une fois/g)!.length, 1);
    });

    it('refuses a token without confirm', async () => {
      const { confirmationToken } = data(await h.call('update_reading_status', args));
      assert.match(errorText(await h.call('update_reading_status', { ...args, confirmationToken })), /without confirm: true/);
    });
  });

  describe('update_reading_status', () => {
    it('shows before and after, and records today when starting or finishing', async () => {
      const p = data(await h.call('update_reading_status', { id: 'aliss', status: 'reading' }));
      assert.deepEqual(p.before, { status: 'to-read' });
      assert.deepEqual(p.after, { status: 'reading', startedOn: '2026-12-08' });

      await confirmed('update_reading_status', { id: 'aliss', status: 'reading' });
      await confirmed('update_reading_status', { id: 'aliss', status: 'read' });
      assert.deepEqual((await book('aliss'))!.reading, { status: 'read', startedOn: '2026-12-08', finishedOn: '2026-12-08' });
    });

    it('keeps given dates and checks them', async () => {
      await confirmed('update_reading_status', { id: 'fondation', status: 'read', startedOn: '2026-01-10', finishedOn: '2026-02-01' });
      assert.deepEqual((await book('fondation'))!.reading, { status: 'read', startedOn: '2026-01-10', finishedOn: '2026-02-01' });
      assert.match(errorText(await h.call('update_reading_status', { id: 'fondation', status: 'read', startedOn: '2026-03-01', finishedOn: '2026-02-01' })), /before startedOn/);
      assert.match(errorText(await h.call('update_reading_status', { id: 'fondation', status: 'read', finishedOn: '2027-01-01' })), /in the future/);
      assert.match(errorText(await h.call('update_reading_status', { id: 'fondation', status: 'read', finishedOn: '1er mars' })), /YYYY-MM-DD/);
    });

    it('clears the status with "unset" and keeps the rating', async () => {
      await confirmed('update_reading_status', { id: 'dune', status: 'unset' });
      assert.deepEqual((await book('dune'))!.reading, { finishedOn: '2026-02-01T12:00:00.000Z', rating: 4 });
    });

    it('is idempotent', async () => {
      await confirmed('update_reading_status', { id: 'vide', status: 'read' });
      assert.deepEqual((await book('vide'))!.reading, { status: 'read', finishedOn: '2025-03-10T12:00:00.000Z', rating: 5 });
    });

    it('reports an unknown book before any preview', async () => {
      assert.match(errorText(await h.call('update_reading_status', { id: 'nope', status: 'read' })), /No book has the id "nope"/);
    });
  });

  describe('add_note_or_rating', () => {
    it('appends a dated note and keeps the existing notes', async () => {
      const p = data(await h.call('add_note_or_rating', { id: 'etranger', note: 'Meilleur à la relecture.' }));
      assert.equal(p.noteAppended, '[2026-12-08] Meilleur à la relecture.');
      assert.equal(p.existingNotesKept, true);
      await confirmed('add_note_or_rating', { id: 'etranger', note: 'Meilleur à la relecture.' });
      assert.equal((await book('etranger'))!.notes, 'Relu pour le club.\n\n[2026-12-08] Meilleur à la relecture.');
    });

    it('replaces the rating and shows the previous one', async () => {
      const p = data(await h.call('add_note_or_rating', { id: 'etranger', rating: 4 }));
      assert.deepEqual(p.rating, { before: 2, after: 4 });
      await confirmed('add_note_or_rating', { id: 'etranger', rating: 4 });
      assert.equal((await book('etranger'))!.reading!.rating, 4);
      assert.equal((await book('etranger'))!.reading!.status, 'read');
    });

    it('rates a book that had no reading data', async () => {
      await confirmed('add_note_or_rating', { id: 'fondation', rating: 5, note: 'Culte.' });
      const f = (await book('fondation'))!;
      assert.deepEqual(f.reading, { rating: 5 });
      assert.equal(f.notes, '[2026-12-08] Culte.');
    });

    it('needs a rating or a note, and checks both', async () => {
      assert.match(errorText(await h.call('add_note_or_rating', { id: 'dune' })), /Give a rating, a note, or both/);
      assert.match(errorText(await h.call('add_note_or_rating', { id: 'dune', rating: 4.5 })), /whole number/);
      assert.match(errorText(await h.call('add_note_or_rating', { id: 'dune', note: 'x'.repeat(2001) })), /limited to 2000/);
    });
  });

  it('logs every call without personal text', async () => {
    await confirmed('add_note_or_rating', { id: 'etranger', note: 'Mon avis très personnel' });
    await h.call('get_book', { id: 'nope' });
    await h.call('search_books', { minRating: 'beaucoup' });

    const [preview, write, notFound, invalid] = h.audit;
    assert.deepEqual(preview!.params, { id: 'etranger', note: '[redacted 23 chars]' });
    assert.deepEqual(preview!.result, { status: 'preview', id: 'etranger', written: false });
    assert.equal(write!.outcome, 'ok');
    assert.deepEqual(write!.result, { status: 'written', id: 'etranger', written: true });
    assert.match(String((write!.params as Record<string, unknown>)['confirmationToken']), /^\[redacted/);
    assert.equal(notFound!.outcome, 'tool_error');
    assert.equal(invalid!.outcome, 'tool_error');
    assert.match(String(invalid!.result!['error']), /minRating/);
    for (const entry of h.audit) {
      assert.doesNotMatch(JSON.stringify(entry), /très personnel|Relu pour le club/);
      assert.ok(entry.durationMs >= 0 && entry.resultChars > 0);
    }
  });
});
