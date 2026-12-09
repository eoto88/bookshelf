# Bookshelf

Home library catalogue: Angular 22 app (`src/`), a zero-dependency Node.js API in TypeScript
(`server/`), and an MCP server for Claude (`mcp/`). Node.js 26+ runs the `.ts` files directly
(type stripping): there is no build step for the server or the MCP server.

## Commands

| Task | Command |
| --- | --- |
| API (port 3000, restarts on change) | `npm run api` |
| Angular dev server (port 4200, proxies `/api`) | `npm start` |
| Frontend tests (Vitest) | `npm test -- --watch=false` |
| API tests (node:test) | `npm run test:api` |
| Install the MCP server's dependencies (once) | `npm --prefix mcp install` |
| MCP server tests (unit + stdio integration) | `npm run test:mcp` |
| Type-check the MCP server | `npm --prefix mcp run typecheck` |
| Type-check the API | `npx tsc -p server/tsconfig.json` |
| Run the MCP server by hand (needs the API) | `BOOKSHELF_API_URL=http://localhost:3000 node mcp/src/stdio.ts` |
| Inspect the MCP server | see `docs/mcp-inspector.md` |
| Re-record the README demo GIF (from `mcp/`, needs Pillow) | `node demo/record.ts && python3 demo/render.py` |

CI (`.github/workflows/ci.yml`) runs all of the above on Node 26 and builds the Docker images,
on every push to `main` and every pull request. Actions are pinned to a commit SHA.
`.github/workflows/docker.yml` publishes the images on GHCR (`ghcr.io/eoto88/bookshelf-api` and
`-frontend`, `linux/amd64`: the server is x86-64-v1, so no base image needing v2). `compose.yaml`
pulls them; `compose.build.yaml` builds them locally instead.

Never start the MCP server with `npm run …` in a client config: npm prints a banner on stdout,
which corrupts the stdio protocol.

## Layout

- `src/app/models/book.ts`: the `Book` model, shared by the app, the API and the MCP server.
  Server-side code imports it with the `.ts` extension; Angular code without.
- `server/db.ts`: `BookDb` (whole collection in memory, atomic JSON writes) and `normalize()`,
  which rebuilds each book field by field. A new `Book` field must be added there too, or the
  API drops it. `version` is owned by `BookDb` (+1 per save); clients send it back in
  `If-Match` and get a 409 `versionConflict` if the book changed meanwhile.
- `server/auth.ts`: optional OpenID Connect sign-in (Authelia), on when `OIDC_ISSUER` is set.
  Every `/api` route except `/api/health` and `/api/auth/*` then needs the encrypted session
  cookie or `Authorization: Bearer <API_TOKEN>` (what the MCP server sends, from
  `BOOKSHELF_API_TOKEN`). The app checks the session in `src/main.ts` before bootstrapping.
- `mcp/src/`: `server.ts` builds the server (transport-independent), `stdio.ts` is the entry
  point, `tools/read.ts` and `tools/write.ts` the tools, `library.ts` the pure query, stats and
  recommendation logic, `confirm.ts` the HMAC confirmation tokens, `audit.ts` the call log.

## Rules for the MCP server

- It reads and writes **only through the REST API** (`HttpBackend`), never `data/books.json`
  directly: the API must stay the single writer.
- Write tools go through `twoStep()` (preview, then `confirm: true` + `confirmationToken`) and
  are registered only when `policy.canWrite`. Don't add a delete tool without discussing it.
- Each tool uses `defineTool()` with a `.strict()` Zod schema, honest annotations, and error
  messages that tell the model what to do next.
- Nothing may be written to stdout. Logs go to stderr; personal text (notes, comments,
  borrowers) is redacted in `audit.ts`.
- `docs/security.md` is the threat model: update it when a tool, a protection or a known risk
  changes. Book content returned to the model is untrusted (see `isSuspicious()` and the
  200-character clipping in `library.ts`).
- Tests run against the real API on a free port (`mcp/test/helpers.ts`), never against `data/`.

## Conventions

- Conventional Commits, small and focused, descriptions in French
  (`feat(mcp): ajoute …`).
- Code, comments, README and messages shown to the model are in English. The app is bilingual
  (`src/app/i18n/`).
- `data/` holds the owner's real library: don't modify it. Use a copy for manual tests.
