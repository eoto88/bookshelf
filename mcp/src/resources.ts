import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { LibraryBackend } from './backend.ts';
import { genres, STATUS_DESCRIPTIONS, STATUS_VALUES } from './library.ts';

/** Reference lists the model (or the user, in the client's UI) can read before filtering. */
export function registerResources(server: McpServer, backend: LibraryBackend): void {
  server.registerResource(
    'genres',
    'bookshelf://genres',
    {
      title: 'Genres in the library',
      description: 'Every genre used in the library, with how many books have it, most common first.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(genres(await backend.list())) }],
    }),
  );

  server.registerResource(
    'statuses',
    'bookshelf://statuses',
    {
      title: 'Reading statuses',
      description: 'The reading statuses a book can have, and the loan filter.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify({
            readingStatuses: STATUS_VALUES.map((value) => ({ value, description: STATUS_DESCRIPTIONS[value] })),
            loanFilter: { value: 'lent', description: 'Currently lent to a friend. Independent of the reading status.' },
          }),
        },
      ],
    }),
  );
}
