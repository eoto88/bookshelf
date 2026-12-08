import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { LibraryBackend } from './backend.ts';
import { registerResources } from './resources.ts';
import { registerReadTools } from './tools/read.ts';

export interface ServerContext {
  backend: LibraryBackend;
}

export const SERVER_NAME = 'bookshelf';
export const SERVER_VERSION = '0.1.0';

const INSTRUCTIONS = `Gives access to the user's personal book library (the books they own).
Book ids come from search_books or list_books. Lists return short summaries: call get_book for details.
The bookshelf://genres and bookshelf://statuses resources list the values filters accept.`;

/** Builds the MCP server, independent of the transport it will be connected to. */
export function createServer({ backend }: ServerContext): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerResources(server, backend);
  registerReadTools(server, backend);
  return server;
}
