import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { LibraryBackend } from './backend.ts';

export interface ServerContext {
  backend: LibraryBackend;
}

export const SERVER_NAME = 'bookshelf';
export const SERVER_VERSION = '0.1.0';

const INSTRUCTIONS = `Gives access to the user's personal book library (the books they own).`;

/** Builds the MCP server, independent of the transport it will be connected to. */
export function createServer(_ctx: ServerContext): McpServer {
  return new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
}
