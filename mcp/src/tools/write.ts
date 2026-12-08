import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type Book, foldText, READING_STATUSES, type Reading } from '../../../src/app/models/book.ts';
import type { LibraryBackend, NewBook } from '../backend.ts';
import type { ConfirmationTokens } from '../confirm.ts';
import { detail, ratingSchema, STATUS_VALUES } from '../library.ts';
import type { Policy } from '../server.ts';
import { defineTool, ToolError } from '../tool.ts';
import { bookId } from './read.ts';

export const MAX_NOTE_CHARS = 2_000;

/** Every write tool takes these two extra arguments. */
const confirmation = {
  confirm: z.boolean().default(false).describe('Leave out (or false) to get a preview. true to apply the previewed change.'),
  confirmationToken: z.string().max(100).optional().describe('Token returned by the preview. Required with confirm: true.'),
};

const date = (name: string) => z.iso.date({ error: `${name} must be a date written YYYY-MM-DD` });
const text = (max: number, what: string) => z.string().trim().min(1, `${what} must not be empty`).max(max, `${what} is limited to ${max} characters`);

const TWO_STEP_NOTE =
  ' Two steps: called without confirm, it only returns a preview and a confirmationToken. ' +
  'Show the preview to the user and wait for their approval, then call again with the same arguments, ' +
  'confirm: true and the confirmationToken.';

export interface WriteContext {
  backend: LibraryBackend;
  tokens: ConfirmationTokens;
  policy: Policy;
  /** Local date, YYYY-MM-DD. */
  today: () => string;
}

/**
 * Runs a write in two steps. `state` is what the preview was computed from: if it changes
 * before the confirmation (someone edited the book, the date changed), the token is refused.
 */
async function twoStep(
  ctx: WriteContext,
  tool: string,
  args: { confirm: boolean; confirmationToken?: string | undefined },
  state: unknown,
  preview: Record<string, unknown>,
  apply: () => Promise<Book>,
): Promise<{ data: Record<string, unknown>; text?: string }> {
  // Write tools aren't registered in read-only mode; this guard covers any future path that would reach them.
  if (!ctx.policy.canWrite) throw new ToolError('The bookshelf is in read-only mode: no changes can be made.');
  const { confirm, confirmationToken, ...params } = args;

  if (!confirm) {
    if (confirmationToken) throw new ToolError('confirmationToken was given without confirm: true. Add confirm: true to apply the change.');
    const { token, expiresAt } = ctx.tokens.issue(tool, params, state);
    return {
      data: { status: 'preview', written: false, ...preview, confirmationToken: token, expiresAt },
      text:
        'Preview only: nothing has been written. Show these changes to the user and ask for approval. ' +
        `If they agree, call ${tool} again with the same arguments plus confirm: true and this confirmationToken.`,
    };
  }

  if (!confirmationToken) {
    throw new ToolError(`confirm: true needs the confirmationToken of a preview. Call ${tool} without confirm first, and show the preview to the user.`);
  }
  const refused = ctx.tokens.check(confirmationToken, tool, params, state);
  if (refused) throw new ToolError(refused);
  const book = await apply();
  return { data: { status: 'written', written: true, id: book.id, book: detail(book) }, text: 'Done: the change is saved.' };
}

async function findBook(backend: LibraryBackend, id: string): Promise<Book> {
  const book = await backend.get(id);
  if (!book) throw new ToolError(`No book has the id "${id}". Use search_books to find the right id.`);
  return book;
}

export function registerWriteTools(server: McpServer, ctx: WriteContext): void {
  const { backend } = ctx;

  defineTool(server, {
    name: 'add_book',
    title: 'Add a book',
    description: 'Adds a book to the library. The preview warns about books with the same title and author already there.' + TWO_STEP_NOTE,
    input: z
      .object({
        title: text(300, 'title'),
        author: text(200, 'author').optional(),
        genre: text(100, 'genre').optional().describe('Prefer a genre already in use (bookshelf://genres).'),
        year: z.number().int().min(0).max(new Date().getFullYear() + 1).optional().describe('Publication year.'),
        isbn: z.string().trim().regex(/^[\dXx-]{10,17}$/, 'isbn must be an ISBN-10 or ISBN-13 (digits, X and hyphens)').optional(),
        publisher: text(200, 'publisher').optional(),
        location: text(200, 'location').optional().describe('Where the book is shelved.'),
        notes: text(MAX_NOTE_CHARS, 'notes').optional(),
        status: z.enum(READING_STATUSES).optional().describe('Reading status. Leave out if unknown.'),
        rating: ratingSchema.optional(),
        ...confirmation,
      })
      .strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async handler(args) {
      const { confirm, confirmationToken, status, rating, ...fields } = args;
      const reading: Reading = { ...(status && { status }), ...(rating !== undefined && { rating }) };
      const book: NewBook = { ...fields, author: fields.author ?? '', ...(Object.keys(reading).length && { reading }) };

      const key = (b: { title: string; author?: string }) => `${foldText(b.title)}|${foldText(b.author ?? '')}`;
      const duplicates = (await backend.list()).filter((b) => key(b) === key(book)).map((b) => ({ id: b.id, title: b.title, author: b.author }));
      const preview = {
        action: 'create',
        book,
        ...(duplicates.length && { warning: 'The library already has a book with this title and author.', duplicates }),
      };
      return twoStep(ctx, 'add_book', args, { duplicates, today: ctx.today() }, preview, () => backend.create(book));
    },
  });

  defineTool(server, {
    name: 'update_reading_status',
    title: 'Update reading status',
    description:
      'Sets a book\'s reading status. Moving to "reading" records today as the start date (and clears an earlier ' +
      'finish date), and to "read" records today as the finish date, unless dates are given. "unset" removes the status and keeps dates and rating.' +
      TWO_STEP_NOTE,
    input: z
      .object({
        id: bookId,
        status: z.enum(STATUS_VALUES, { error: `status must be one of: ${STATUS_VALUES.join(', ')}` }),
        startedOn: date('startedOn').optional(),
        finishedOn: date('finishedOn').optional(),
        ...confirmation,
      })
      .strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async handler(args) {
      const book = await findBook(backend, args.id);
      const today = ctx.today();
      const after = nextReading(book.reading, args, today);
      const preview = { action: 'update', id: book.id, title: book.title, before: book.reading ?? {}, after: after ?? {} };
      return twoStep(ctx, 'update_reading_status', args, { book, today }, preview, () => backend.replace(withReading(book, after)));
    },
  });

  defineTool(server, {
    name: 'add_note_or_rating',
    title: 'Add a note or rating',
    description:
      'Rates a book from 1 to 5 (replacing any previous rating) and/or adds a dated comment at the end of its notes ' +
      '(existing notes are kept).' +
      TWO_STEP_NOTE,
    input: z
      .object({
        id: bookId,
        rating: ratingSchema.optional(),
        note: text(MAX_NOTE_CHARS, 'note').optional().describe('Comment to append to the book\'s notes. It is prefixed with today\'s date.'),
        ...confirmation,
      })
      .strict()
      .refine((a) => a.rating !== undefined || a.note !== undefined, { error: 'Give a rating, a note, or both.' }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async handler(args) {
      const book = await findBook(backend, args.id);
      const today = ctx.today();
      const entry = args.note && `[${today}] ${args.note}`;
      const updated: Book = {
        ...withReading(book, args.rating === undefined ? book.reading : { ...book.reading, rating: args.rating }),
        ...(entry && { notes: book.notes ? `${book.notes}\n\n${entry}` : entry }),
      };
      const preview = {
        action: 'update',
        id: book.id,
        title: book.title,
        ...(args.rating !== undefined && { rating: { before: book.reading?.rating ?? null, after: args.rating } }),
        ...(entry && { noteAppended: entry, existingNotesKept: !!book.notes }),
      };
      return twoStep(ctx, 'add_note_or_rating', args, { book, today }, preview, () => backend.replace(updated));
    },
  });
}

/** The reading part after a status change. Exported for unit tests. */
export function nextReading(
  previous: Reading | undefined,
  change: { status: (typeof STATUS_VALUES)[number]; startedOn?: string | undefined; finishedOn?: string | undefined },
  today: string,
): Reading | undefined {
  const next: Reading = { ...previous };
  if (change.status === 'unset') delete next.status;
  else next.status = change.status;

  const startsAgain = change.status === 'reading' && previous?.status !== 'reading';
  if (change.startedOn) next.startedOn = change.startedOn;
  else if (startsAgain) next.startedOn = today;
  // A new reading is not finished: an earlier finish date (a re-read) would otherwise come before the new start.
  if (startsAgain && !change.finishedOn) delete next.finishedOn;

  if (change.finishedOn) next.finishedOn = change.finishedOn;
  else if (change.status === 'read' && previous?.status !== 'read') next.finishedOn = today;

  for (const [name, value] of [['startedOn', next.startedOn], ['finishedOn', next.finishedOn]] as const) {
    if (value && value.slice(0, 10) > today) throw new ToolError(`${name} (${value}) is in the future.`);
  }
  if (next.startedOn && next.finishedOn && next.finishedOn.slice(0, 10) < next.startedOn.slice(0, 10)) {
    throw new ToolError(`finishedOn (${next.finishedOn}) is before startedOn (${next.startedOn}).`);
  }
  return Object.keys(next).length ? next : undefined;
}

function withReading(book: Book, reading: Reading | undefined): Book {
  const { reading: _, ...rest } = book;
  return reading && Object.keys(reading).length ? { ...rest, reading } : rest;
}
