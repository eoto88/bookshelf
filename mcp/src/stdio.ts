#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { withAudit } from './audit.ts';
import { HttpBackend } from './backend.ts';
import { loadConfig } from './config.ts';
import { createServer } from './server.ts';

/**
 * Local entry point: Claude Desktop or Claude Code starts this process and talks to it over
 * stdin/stdout. stdout belongs to the protocol, so every message here goes to stderr.
 */
const log = (message: string) => process.stderr.write(`[bookshelf-mcp] ${message}\n`);

let config;
try {
  config = loadConfig();
} catch (e) {
  log(`configuration error: ${(e as Error).message}`);
  process.exit(1);
}

const server = createServer({
  backend: new HttpBackend(config.apiUrl, { token: config.apiToken }),
  policy: { canWrite: !config.readOnly },
  secret: config.secret,
  confirmationTtlMs: config.confirmationTtlMs,
});
await server.connect(withAudit(new StdioServerTransport()));
log(`ready: API ${config.apiUrl}, ${config.readOnly ? 'read-only mode' : 'writes allowed with confirmation'}`);
