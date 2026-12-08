# Checking the MCP server with MCP Inspector

[MCP Inspector](https://github.com/modelcontextprotocol/inspector) is the official tool for
calling an MCP server by hand. Use it after changing a tool, before trying it in Claude.
These steps were last run with Inspector 2.18.0.

Work on a **copy** of the library so that test writes don't touch your real books:

```bash
mkdir -p /tmp/bookshelf-check && cp data/books.json /tmp/bookshelf-check/
PORT=3999 DATA_FILE=/tmp/bookshelf-check/books.json npm run serveur
```

All commands below run from the `mcp/` folder, in a second terminal.

## Option 1: the web UI

```bash
npx -y @modelcontextprotocol/inspector@2.18.0 -e BOOKSHELF_API_URL=http://localhost:3999 node src/stdio.ts
```

Inspector does not pass your shell's environment to the server it starts: settings go
through `-e NAME=value`.

Open the address it prints (it includes a session token), click **Connect**, then go through
this checklist.

| # | Where | Do | Expect |
| --- | --- | --- | --- |
| 1 | Tools → List Tools | | 8 tools. The 5 read tools show `readOnlyHint: true`; `update_reading_status` and `add_note_or_rating` show `destructiveHint: true` |
| 2 | `search_books` | `author: tremblay` | Short summaries, `status: "unset"` for books never sorted |
| 3 | `search_books` | no argument | Error: *Give at least one search criterion…* |
| 4 | `list_books` | `filter: lent`, `pageSize: 5` | Only lent books, `nextPage` when there are more |
| 5 | `get_book` | `id: nope` | Error: *No book has the id "nope". Use search_books…* |
| 6 | `update_reading_status` | an id from step 2, `status: read` | `status: "preview"`, `before`/`after`, a `confirmationToken`. Nothing is written yet |
| 7 | same tool | same arguments, `confirm: true`, **no** token | Error asking for the preview's token |
| 8 | same tool | same arguments, `confirm: true`, the token | `status: "written"`. The book now shows `finishedOn` |
| 9 | same tool | repeat step 8 with the same token | Error: the book changed since the preview |
| 10 | `add_note_or_rating` | `rating: 5`, `note: test`, then confirm | Rating replaced, dated note appended to the existing notes |
| 11 | Resources | read `bookshelf://genres` and `bookshelf://statuses` | Genres with counts; the four statuses |
| 12 | The server's stderr, shown by Inspector | | One JSON line per call. The `note` shows as `[redacted 4 chars]` |

Then check read-only mode: stop Inspector, start it again with an extra
`-e BOOKSHELF_MCP_READONLY=true`, and list the tools. Only the 5 read tools must be there.

## Option 2: the command line

The same calls, scriptable, without a browser:

```bash
INSPECT="npx -y @modelcontextprotocol/inspector@2.18.0 --cli -e BOOKSHELF_API_URL=http://localhost:3999 node src/stdio.ts"

$INSPECT --method tools/list
$INSPECT --method tools/call --tool-name search_books --tool-arg author=tremblay
$INSPECT --method tools/call --tool-name update_reading_status --tool-arg id=<id> --tool-arg status=read
$INSPECT --method resources/read --uri bookshelf://statuses
```

The confirmed write (step 8) is easier in the web UI: each CLI call starts a new server process
with a new random signing key, so a token from one call is refused by the next. To test it from
the command line, pass the same key to both calls with `-e BOOKSHELF_MCP_SECRET=<32+ characters>`.

When you're done, stop the API and delete `/tmp/bookshelf-check`.
