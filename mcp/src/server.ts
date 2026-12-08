import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { LibraryBackend } from './backend.ts';
import { ConfirmationTokens } from './confirm.ts';
import { registerResources } from './resources.ts';
import { registerReadTools } from './tools/read.ts';
import { registerWriteTools } from './tools/write.ts';

export interface ServerContext {
  backend: LibraryBackend;
  /** Signs confirmation tokens. */
  secret: Buffer;
  confirmationTtlMs: number;
  /** Clock, replaced in tests. */
  now?: () => number;
}

export const SERVER_NAME = 'bookshelf';
export const SERVER_VERSION = '0.1.0';

const INSTRUCTIONS = `Gives access to the user's personal book library (the books they own).
Book ids come from search_books or list_books. Lists return short summaries: call get_book for details.
The bookshelf://genres and bookshelf://statuses resources list the values filters accept.
Write tools (add_book, update_reading_status, add_note_or_rating) work in two steps: the first call
returns a preview and a confirmationToken. Show the preview to the user and only call again with
confirm: true and the token once they have approved it. Never confirm on your own initiative.`;

/** Builds the MCP server, independent of the transport it will be connected to. */
export function createServer(ctx: ServerContext): McpServer {
  const { backend } = ctx;
  const now = ctx.now ?? Date.now;
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerResources(server, backend);
  registerReadTools(server, backend);
  registerWriteTools(server, {
    backend,
    tokens: new ConfirmationTokens(ctx.secret, ctx.confirmationTtlMs, now),
    today: () => new Date(now()).toLocaleDateString('en-CA'), // YYYY-MM-DD, local time
  });
  return server;
}
