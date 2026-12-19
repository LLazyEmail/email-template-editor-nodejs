# Architecture

How the `email-template-editor-nodejs` REST API is put together, verified against the code in `src/` on `main`.
This document explains **how** requests flow through the server and where each rule lives.
For the per-route reference (methods, bodies, responses), use `openapi.json` (served at `GET /openapi.json`) and the endpoint table in `README.md`; once the HTTP API reference in `docs/api.md` is merged, that is the place for route-by-route details.

The end-to-end behaviour described here is exercised over real HTTP by `test/http-integration-smoke.test.ts`.

## Contents

- [Big picture](#big-picture)
- [Startup and shutdown](#startup-and-shutdown)
- [Configuration](#configuration)
- [Middleware pipeline](#middleware-pipeline)
- [Routing and modules](#routing-and-modules)
- [Validation](#validation)
- [Storage layer](#storage-layer)
- [Data model](#data-model)
- [Rendering pipeline](#rendering-pipeline)
- [Sent-emails log](#sent-emails-log)
- [Error handling](#error-handling)
- [OpenAPI contract](#openapi-contract)
- [Docker](#docker)
- [Tests](#tests)
- [Known behaviours and caveats](#known-behaviours-and-caveats)

## Big picture

The service is a single Node 24 process running Express 5. It keeps all data in one JSON file (`db.json`) and writes rendered emails as static HTML files under the public directory. There is no database server, no authentication and no mail transport.

```
client
  │  HTTP
  ▼
src/server.ts ── loads config, opens the store, listens, handles SIGTERM/SIGINT
  │
  ▼
src/app.ts    ── helmet → cors → request-id → pino-http → express.json → express.static
  │
  ▼
src/routes.ts ── composition root: store → services → controllers → routers
  │                /health, /openapi.json
  │                /templates                      templates module
  │                /templates/:templateId/tree     tree module
  │                /templates/:templateId/elements elements module
  │                /templates/:templateId/generate generate module
  │                /templates/:templateId/send     sent-emails module (send)
  │                /sent-emails                    sent-emails module (log)
  ▼
router → validate(zod) → controller → service → TemplateStore (JsonFileStore → db.json)
  │
  ▼
not-found → error-handler   (one JSON error shape for everything)
```

Each feature module follows the same layout:

| File                     | Responsibility                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `<module>.router.ts`     | Declares routes and attaches `validate({ params, body })`.                                      |
| `<module>.schemas.ts`    | zod schemas for params, bodies and documented responses (also used by OpenAPI).                 |
| `<module>.controller.ts` | HTTP adapter: reads the already-validated request, calls the service, writes the response.      |
| `<module>.service.ts`    | Business rules. Talks to storage only through `TemplateStore` and throws `AppError` subclasses. |

Dependencies are passed in explicitly (`createApp({ config, store, logger })`), which lets tests build an app with a temporary `db.json` and public directory.

## Startup and shutdown

`src/server.ts`:

1. `loadConfig()` reads and validates environment variables. Invalid configuration throws `ConfigError` before anything listens.
2. `createLogger(config)` builds the pino logger.
3. `new JsonFileStore(config.dbFile)` and `await store.init()`. `init()` runs an empty update, which creates the file (and its parent directory) with `{ templates: [], sentEmails: [] }` if it does not exist, and rewrites it in normalized form if it does.
4. `createApp(...)` builds the Express app, then `app.listen(config.port)`. A listen error (for example `EADDRINUSE`) is logged as fatal and the process exits with code 1.
5. If `main()` rejects, the error is written to stderr (the logger may not exist yet) and the process exits with code 1.

Shutdown: on `SIGTERM` or `SIGINT` the server stops accepting connections (`server.close`) and closes idle keep-alive connections (`server.closeIdleConnections()`), then exits 0. A 10-second unref'd timer forces exit 1 if connections do not drain. `unhandledRejection` is logged but does not stop the process.

## Configuration

`src/config/env.ts` validates `process.env` with zod. `.env` files are **not** loaded automatically by the app; set variables in the environment (or pass them through Docker). `.env.example` lists them.

| Variable      | Default       | Notes                                                                                                                     |
| ------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`    | `development` | `development`, `production` or `test`. Development uses pretty, single-line logs and includes the stack in 500 responses. |
| `PORT`        | `9000`        | Integer 1–65535.                                                                                                          |
| `DB_FILE`     | `./db.json`   | Resolved to an absolute path.                                                                                             |
| `PUBLIC_DIR`  | `./public`    | Resolved to an absolute path; served statically, generated HTML goes to `<PUBLIC_DIR>/generated/`.                        |
| `CORS_ORIGIN` | `*`           | `*` allows any origin; otherwise a comma-separated allow-list (trimmed, empty entries dropped).                           |
| `BODY_LIMIT`  | `50mb`        | Passed to `express.json`. Template trees contain full HTML documents, hence the large default.                            |
| `LOG_LEVEL`   | `info`        | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`.                                                             |

## Middleware pipeline

Registered in `src/app.ts`, in this order:

1. **`x-powered-by` disabled.**
2. **helmet** with `contentSecurityPolicy: false` and `crossOriginResourcePolicy: cross-origin`. Generated emails are full HTML documents with inline styles and remote images that are opened directly in the browser, so a strict CSP or same-origin resource policy would break them.
3. **cors** with `origin: config.corsOrigin`, exposing the `X-Request-Id` header to browser clients.
4. **request-id** (`src/common/middleware/request-id.ts`): reuses an incoming `X-Request-Id` if it matches `/^[\w.-]{1,128}$/`, otherwise generates a UUID. The id is stored on `req.id` and echoed in the `X-Request-Id` response header.
5. **pino-http**: one log line per request, using `req.id` as the request id. `/health` is excluded from automatic logging so health checks stay quiet.
6. **`express.json({ limit })`**: parses JSON bodies up to `BODY_LIMIT`.
7. **`express.static(config.publicDir)`**: serves files from the public directory, including `/generated/<templateId>.html`. It runs before the API routes; a request that does not match a file falls through.
8. **API routes** from `createRoutes`.
9. **not-found** (`src/common/middleware/not-found.ts`): any unmatched request becomes `NotFoundError("Route <METHOD> <path> not found")`.
10. **error-handler** (`src/common/middleware/error-handler.ts`): the single place that turns errors into responses (see [Error handling](#error-handling)). Express 5 forwards rejected promises from async handlers to it automatically.

## Routing and modules

`src/routes.ts` is the composition root. It creates each service with the store (and `publicDir` where files are involved), wraps it in a controller and mounts the router:

| Mount path                        | Module        | What it manages                                                  |
| --------------------------------- | ------------- | ---------------------------------------------------------------- |
| `/health`                         | –             | Liveness: `{ "status": "ok" }`.                                  |
| `/openapi.json`                   | –             | The generated OpenAPI 3.1 document.                              |
| `/templates`                      | `templates`   | List, create, get, rename and delete templates.                  |
| `/templates/:templateId/tree`     | `tree`        | Read or replace a template's tree; add, update and delete nodes. |
| `/templates/:templateId/elements` | `elements`    | The template's library of reusable elements.                     |
| `/templates/:templateId/generate` | `generate`    | Render the tree to a static HTML file.                           |
| `/templates/:templateId/send`     | `sent-emails` | Render and record a "send" in the log.                           |
| `/sent-emails`                    | `sent-emails` | Read the log.                                                    |

Template-scoped routers are created with `Router({ mergeParams: true })` so they can read `:templateId` from the mount path, and each of their routes validates it with `templateParamsSchema`.

Shared helpers in `src/modules/templates/templates.helpers.ts`:

- `findTemplate(data, id)` returns the template or throws `404 NOT_FOUND`. Every template-scoped service uses it, so an unknown template always gives the same error.
- `touch(template)` sets `updatedAt` to the current time; it is called after every change to a template's name, tree or elements.
- `toSummary(template)` strips `tree` and `elements` from list/detail responses.

Module behaviour worth knowing:

- **templates**: ids are server-generated UUIDs. `GET /templates` returns summaries sorted by `updatedAt` descending; when timestamps are equal the later-created template comes first (the array is reversed before a stable sort). Deleting a template removes it from `db.json` and then deletes `<PUBLIC_DIR>/generated/<templateId>.html` if it exists. Sent-email log entries are kept.
- **tree**: node keys must be unique within a template. Replacing the tree checks the new tree for duplicates (`409 CONFLICT`). Adding a node checks the new subtree against existing keys and against itself, then appends it to the children of `parentKey` (`404` if the parent is missing). Updating changes `title`/`value` only; deleting removes the node and its subtree. Tree walking lives in pure helpers in `tree.helpers.ts` that mutate the tree in place.
- **elements**: element keys are unique within a template (`409` on duplicates). A missing `value` on create is stored as `""`. Updates need at least one of `title` or `value`.
- Node keys and element keys are independent, and keys are only unique within one template, not across templates.

## Validation

`src/common/middleware/validate.ts` validates `params` and then `body` (query strings are not validated anywhere). For each:

- the input is parsed with `safeParse`; a missing body is treated as `{}`;
- on success, `req.body` / `req.params` are **replaced** by the parsed value, so defaults are applied (for example a missing node `value` becomes `""`) and unknown keys are stripped by zod objects;
- on failure, every issue from every location is collected as `{ location, path, message }` (`path` is dot-joined) and passed on as `400 VALIDATION_ERROR`.

Notable schema rules:

- `templateId` must match `/^[\w-]{1,128}$/`, because the id also names the generated HTML file.
- Template names are trimmed, 1–200 characters.
- Node and element keys are trimmed and must not be empty. Keys in paths are URL-encoded by clients.
- Tree nodes are recursive (`z.lazy`): `{ key, title, value?, children? }`.
- Send body: 1–50 valid email addresses in `to`, trimmed `subject` of 1–300 characters.

## Storage layer

`src/storage/template-store.ts` defines the persistence port:

```ts
interface TemplateStore {
  read(): Promise<DbData>;
  update<T>(mutate: (data: DbData) => T | Promise<T>): Promise<T>;
}
```

Services depend only on this interface, so the JSON implementation could be replaced by SQLite or Postgres without changing them.

`JsonFileStore` (`src/storage/json-file-store.ts`) stores everything in one JSON file:

- **Reads** load and parse the whole file every time, so callers get a fresh snapshot; mutating it has no effect on disk.
- **Missing or empty file** is treated as an empty database. Invalid JSON throws `StorageError`, which surfaces as `500 INTERNAL_ERROR`.
- **Writes are serialized** through a promise queue: each `update` waits for the previous one, loads the current data, runs `mutate`, then saves. Concurrent requests therefore cannot lose each other's writes. If `mutate` throws, nothing is written and the queue keeps going.
- **Saves are atomic**: the data is written to `<file>.<uuid>.tmp` and renamed over the target; on failure the temp file is removed.
- **Every `update` writes**, even if `mutate` changed nothing.
- **Normalization on load** (`normalize`):
  - a pre-v3 file with `recipeTemplate: { tree, options }` and no `templates` array becomes one template named `"Default template"` (`MIGRATED_TEMPLATE_NAME`), with `options` as its `elements` and a new UUID; the old key is dropped on the next save;
  - if `templates` already exists, a leftover `recipeTemplate` is kept untouched rather than silently discarded;
  - missing `templates` / `sentEmails` become `[]`, non-object template entries are dropped, and missing `tree` / `elements` become `[]`;
  - unknown top-level keys are preserved;
  - a non-object root (for example a JSON array) becomes an empty database.

The store is safe for concurrent requests **within one process**. Two processes writing the same file would not coordinate.

## Data model

`src/storage/db.types.ts`:

```ts
interface TreeNode {
  title: string;
  key: string;
  value: string;
  children?: TreeNode[];
}
interface Element {
  key: string;
  title: string;
  value: string;
}

interface Template {
  id: string;
  name: string;
  tree: TreeNode[];
  elements: Element[];
  createdAt: string;
  updatedAt: string; // ISO 8601
}

interface SentEmail {
  id: string;
  templateId: string;
  templateName: string; // name at send time, kept after deletion
  to: string[];
  subject: string;
  html: string; // snapshot of the rendered template
  status: "logged"; // no delivery yet
  createdAt: string;
}

interface DbData {
  templates: Template[];
  sentEmails: SentEmail[];
}
```

In a tree node, `title` doubles as the placeholder (for example `{{items}}`) that the node fills in its parent's `value`. `key` identifies the node for updates and deletes.

## Rendering pipeline

`src/modules/generate/generate-html.ts` turns a tree into one HTML string:

1. The first root node (`tree[0]`) is the starting document; its `value` is the base HTML. Further top-level nodes are ignored.
2. For each child of a node, the child's rendered output replaces the **first occurrence** of the child's `title` in the parent's current HTML (`String.prototype.replace` with a string search).
3. A child with children is rendered recursively first; a leaf contributes its own `value`.
4. The replacement is a function, so `$&`, `$$` and similar sequences in HTML are inserted literally instead of being expanded.
5. Placeholders with no matching child are left in the output as-is.

`renderTree` in `generate.service.ts` wraps this and throws `422 TREE_EMPTY` when the tree has no nodes.

**Generate** (`POST /templates/:templateId/generate`):

1. Reads the template (`404` if unknown) and renders its tree.
2. Writes the HTML to `<PUBLIC_DIR>/generated/<templateId>.html` via a temp file and rename, creating `generated/` if needed.
3. Responds with `{ url }`, an absolute URL built from `req.protocol`, the `Host` header and `/generated/<templateId>.html`. The file is then served by `express.static`.

Generating does not change the template or its `updatedAt`.

## Sent-emails log

"Sending" (`POST /templates/:templateId/send`) does not deliver email: there is no transport. Inside one store update it looks up the template, renders its tree with `renderTree` (so an empty tree gives `422 TREE_EMPTY` and nothing is logged), and appends a `SentEmail` with `status: "logged"`, the template name at that moment and the rendered HTML snapshot. The response is the summary without `html`.

`GET /sent-emails` lists summaries newest first (same reverse-then-stable-sort trick as templates); `GET /sent-emails/:id` returns one entry including `html`. Entries survive renaming or deleting their template.

## Error handling

Every error leaves the server as JSON of this shape:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Template x not found",
    "details": [],
    "requestId": "…"
  }
}
```

`details` is included only when present. Application errors are defined in `src/common/errors.ts`:

| Error                            | Status | Code               |
| -------------------------------- | ------ | ------------------ |
| `ValidationError`                | 400    | `VALIDATION_ERROR` |
| `NotFoundError`                  | 404    | `NOT_FOUND`        |
| `ConflictError`                  | 409    | `CONFLICT`         |
| `AppError(422, "TREE_EMPTY", …)` | 422    | `TREE_EMPTY`       |

The error handler maps other errors as follows:

- body-parser `entity.too.large` → `413 PAYLOAD_TOO_LARGE`;
- body-parser `entity.parse.failed` → `400 INVALID_JSON`;
- other exposed 4xx HTTP errors → same status, `BAD_REQUEST`;
- everything else (including `StorageError` and unexpected exceptions) → `500 INTERNAL_ERROR` with the generic message "Internal server error". Only when `NODE_ENV=development` does the response include `details.stack`.

5xx errors are logged at `error` with the error object; 4xx errors at `warn` with code and status. Logging uses the request logger when available. If headers were already sent, the error is passed to Express's default handler instead.

The logger (`src/common/logger.ts`) redacts `authorization` and `cookie` request headers.

## OpenAPI contract

`src/openapi.ts` builds an OpenAPI 3.1 document from the same zod schemas the routers validate with, so documented request shapes cannot drift from validation. It is served at `GET /openapi.json`. `npm run openapi` (`scripts/write-openapi.ts`) regenerates the committed `openapi.json`, and `test/openapi.test.ts` fails if that file is stale, documents a route the app does not have, or misses one it has.

## Docker

**Production image** (`Dockerfile`), multi-stage on `node:24-alpine`:

- _build_ stage: `npm ci`, copy `tsconfig*.json` and `src/`, `npm run build` → `dist/`.
- _runtime_ stage: `npm ci --omit=dev`, copy `dist/`, `public/` and `db.json` as `/app/data/db.json` (the sample data seeds the image). Defaults: `NODE_ENV=production`, `PORT=9000`, `DB_FILE=/app/data/db.json`, `PUBLIC_DIR=/app/public`. `/app/data` and `/app/public` are owned by the `node` user, and the container runs as `node`.
- `/app/data` is a volume; mount a named volume there so data survives re-creation. Generated HTML is written to `/app/public/generated`, which is not a declared volume.
- `HEALTHCHECK` calls `GET /health` with `wget` every 30 s.
- `.dockerignore` excludes `node_modules`, `dist`, `.env`, `.git`, `.github` and `test`.

**Development** (`docker-compose.yml`): runs `node:24-alpine` with `npm ci && npm run dev`, mounts the repository at `/app` (with a separate `node_modules` volume) and publishes port 9000, using the local `db.json`.

CI (`.github/workflows/ci.yml`) runs two jobs: `build` (`npm ci`, lint, `format:check`, typecheck, tests, build) and `docker` (`docker build`).

## Tests

- `test/app.test.ts`: HTTP behaviour with Supertest against `createApp()` and a temporary `db.json`.
- `test/openapi.test.ts`: OpenAPI contract checks.
- `test/http-integration-smoke.test.ts`: end-to-end workflows over real HTTP against the app listening on an ephemeral port (`listen(0)`), using `fetch`. Covers the template lifecycle, static serving of generated HTML, the sent-emails log, restart persistence, concurrent writes, request ids and error responses.
- `src/**/*.test.ts`: unit tests for pure logic and the store, next to the code.

Vitest picks up `src/**/*.test.ts` and `test/**/*.test.ts`. Tests never touch the real `db.json`.

## Known behaviours and caveats

These are current behaviours observed in the code, recorded so they are not mistaken for bugs without a decision:

- Only `tree[0]` is rendered; additional top-level nodes are ignored.
- A child's `title` replaces only its first occurrence in the parent's HTML, and the match is a plain string search, not a placeholder-aware one.
- The generated URL uses `req.protocol`. The app does not enable `trust proxy`, so behind a TLS-terminating proxy the URL starts with `http://`.
- `generate` does not remove its temp file if writing or renaming fails (the store does clean up its own temp files).
- Deleting a template removes it from storage first and deletes the generated file afterwards; a failure while deleting the file leaves an orphaned HTML file but the template is already gone.
- The store reloads and rewrites the whole file on every update, which is fine for an editor workload but not meant for high write volume or multiple processes.
