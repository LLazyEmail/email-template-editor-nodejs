# HTTP API reference

Human-readable reference for every route of `email-template-editor-nodejs`, checked against the source on `main` (`src/routes.ts`, the `src/modules/*` routers, schemas, controllers and services, and `src/common/middleware/*`) and against a running server.

The machine-readable contract is [`openapi.json`](../openapi.json) (OpenAPI 3.1, generated from the same zod schemas with `npm run openapi` and served at `GET /openapi.json`). If this page and `openapi.json` ever disagree, `openapi.json` and the code win. See [`README.md`](../README.md) for quick start, Docker and migration tables, and [`AGENTS.md`](../AGENTS.md) for contribution rules.

- Default base URL: `http://localhost:9000` (`PORT`).
- Request bodies are JSON (`Content-Type: application/json`). A body sent with another content type is not parsed, so it fails body validation with 400 `VALIDATION_ERROR`.
- Unknown body fields are stripped by the zod schemas; they are not an error.
- Keys in paths (`:key`) must be URL-encoded. Keys and names are trimmed before validation.
- Every template-scoped path starts with `/templates/:templateId`. `templateId` must match `^[\w-]{1,128}$` (1–128 letters, digits, `_` or `-`); anything else is 400 `VALIDATION_ERROR`.

## Cross-cutting behavior

### Request id

Every response carries an `X-Request-Id` header. If the request sends an `X-Request-Id` matching `^[\w.-]{1,128}$`, it is reused; otherwise the server generates a UUID. The same value appears as `error.requestId` in error bodies. CORS exposes the header (`Access-Control-Expose-Headers: X-Request-Id`). Source: `src/common/middleware/request-id.ts`.

### Security and CORS

- `helmet` sets its default security headers, with the Content-Security-Policy disabled and `Cross-Origin-Resource-Policy: cross-origin` so generated email HTML with remote images can be opened directly. `X-Powered-By` is disabled.
- CORS origin is `*` by default (any origin is allowed) or the comma-separated allow-list in `CORS_ORIGIN`.
- `PUBLIC_DIR` is served as static files, so generated templates are available at `GET /generated/<templateId>.html`. A missing static file falls through to the JSON 404.

### Errors

Every error uses one JSON shape (`src/common/middleware/error-handler.ts`):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "location": "body", "path": "name", "message": "name must not be empty" }],
    "requestId": "8d466a15-a7bb-4aa8-8a46-35eb14f97905"
  }
}
```

`details` is only present when the error has details (for `VALIDATION_ERROR`, an array of `{ location: "params" | "body", path, message }`).

| Status | `code`              | When                                                                                                                               |
| ------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`  | A path parameter or body fails its zod schema, including a `PATCH` with neither `title` nor `value`                                |
| 400    | `INVALID_JSON`      | The request body is not valid JSON                                                                                                 |
| 400    | `BAD_REQUEST`       | Another client error raised by the body parser that is marked as safe to expose                                                    |
| 404    | `NOT_FOUND`         | Unknown template, node, parent node, element or sent email, or a route/method that does not exist                                  |
| 409    | `CONFLICT`          | Duplicate node or element key within a template, or duplicate keys inside a submitted tree                                         |
| 413    | `PAYLOAD_TOO_LARGE` | The JSON body is larger than `BODY_LIMIT` (default `50mb`)                                                                         |
| 422    | `TREE_EMPTY`        | `generate` or `send` on a template whose tree is empty                                                                             |
| 500    | `INTERNAL_ERROR`    | Unexpected error. The message is always `Internal server error`; in `NODE_ENV=development` only, `details` is `{ "stack": "..." }` |

An unknown route or method returns 404 with message `Route <METHOD> <path> not found`.

## Data shapes

| Type               | Shape                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `TemplateSummary`  | `{ id: string, name: string, createdAt: string, updatedAt: string }`                              |
| `TreeNode`         | `{ key: string, title: string, value: string, children?: TreeNode[] }` (`value` defaults to `""`) |
| `Element`          | `{ key: string, title: string, value: string }` (`value` defaults to `""` on create)              |
| `SentEmailSummary` | `{ id, templateId, templateName, to: string[], subject, status: "logged", createdAt }`            |
| `SentEmail`        | `SentEmailSummary` plus `html: string` (snapshot of the rendered template)                        |

Timestamps are ISO 8601 strings written by the server. Node keys and element keys are non-empty strings, unique within a template.

## Route index

| Method | Path                                     | Success |
| ------ | ---------------------------------------- | ------- |
| GET    | `/health`                                | 200     |
| GET    | `/openapi.json`                          | 200     |
| GET    | `/templates`                             | 200     |
| POST   | `/templates`                             | 201     |
| GET    | `/templates/:templateId`                 | 200     |
| PATCH  | `/templates/:templateId`                 | 204     |
| DELETE | `/templates/:templateId`                 | 204     |
| GET    | `/templates/:templateId/tree`            | 200     |
| PUT    | `/templates/:templateId/tree`            | 204     |
| POST   | `/templates/:templateId/tree/nodes`      | 201     |
| PATCH  | `/templates/:templateId/tree/nodes/:key` | 204     |
| DELETE | `/templates/:templateId/tree/nodes/:key` | 204     |
| GET    | `/templates/:templateId/elements`        | 200     |
| POST   | `/templates/:templateId/elements`        | 201     |
| PATCH  | `/templates/:templateId/elements/:key`   | 204     |
| DELETE | `/templates/:templateId/elements/:key`   | 204     |
| POST   | `/templates/:templateId/generate`        | 200     |
| POST   | `/templates/:templateId/send`            | 201     |
| GET    | `/sent-emails`                           | 200     |
| GET    | `/sent-emails/:id`                       | 200     |

## System

### `GET /health`

Liveness check (also used by the Docker `HEALTHCHECK`). Not logged by the request logger.

- **200** `{ "status": "ok" }`

### `GET /openapi.json`

- **200** the OpenAPI 3.1 document, built once at startup from the zod schemas.

## Templates

Source: `src/modules/templates/`.

### `GET /templates`

- **200** `TemplateSummary[]`, most recently changed first (`updatedAt` descending; with equal timestamps the later-created template comes first).

### `POST /templates`

- **Body:** `{ "name": string }` — trimmed, 1–200 characters.
- **201** `TemplateSummary` of the new template. The server generates `id` (a UUID); the tree and elements start empty.
- **400** `VALIDATION_ERROR`, `INVALID_JSON`; **413** `PAYLOAD_TOO_LARGE`.

### `GET /templates/:templateId`

- **200** `TemplateSummary` (no tree or elements; use the tree and elements routes).
- **400** invalid `templateId`; **404** `Template "<id>" not found`.

### `PATCH /templates/:templateId`

- **Body:** `{ "name": string }` — trimmed, 1–200 characters.
- **204** no content. Updates `updatedAt`.
- **400** invalid `templateId` or body; **404** unknown template.

### `DELETE /templates/:templateId`

- **204** no content. Deletes the template and its generated file `<PUBLIC_DIR>/generated/<templateId>.html`. Sent-email log entries for the template are kept.
- **400** invalid `templateId`; **404** unknown template (deleting twice returns 404).

## Tree

Source: `src/modules/tree/`. Mounted at `/templates/:templateId/tree`.

### `GET /templates/:templateId/tree`

- **200** `TreeNode[]`.
- **400** invalid `templateId`; **404** unknown template.

### `PUT /templates/:templateId/tree`

- **Body:** `{ "treeData": TreeNode[] }`. Replaces the whole tree.
- **204** no content. Updates `updatedAt`.
- **400** invalid `templateId` or body; **404** unknown template; **409** `Duplicate tree node key "<key>"` when a key appears twice in `treeData`; **413** body too large.

### `POST /templates/:templateId/tree/nodes`

- **Body:** `{ "parentKey": string, "item": TreeNode }`. Appends `item` (with its subtree) to the children of `parentKey`.
- **201** the stored `item`.
- **400** invalid `templateId` or body; **404** unknown template, or `Parent tree node "<parentKey>" not found`; **409** `Tree node with key "<key>" already exists` (a key of `item` or its subtree is already in the template) or a duplicate key inside `item` itself; **413** body too large.

### `PATCH /templates/:templateId/tree/nodes/:key`

- **Body:** `{ "title"?: string, "value"?: string }` — at least one of the two is required. Children are not changed.
- **204** no content. Updates `updatedAt`.
- **400** invalid params or body; **404** unknown template, or `Tree node "<key>" not found`.

### `DELETE /templates/:templateId/tree/nodes/:key`

- **204** no content. Removes the node and its subtree. Updates `updatedAt`.
- **400** invalid params; **404** unknown template or node.

## Elements

Source: `src/modules/elements/`. The library of reusable elements of one template. Mounted at `/templates/:templateId/elements`.

### `GET /templates/:templateId/elements`

- **200** `Element[]`.
- **400** invalid `templateId`; **404** unknown template.

### `POST /templates/:templateId/elements`

- **Body:** `{ "key": string, "title": string, "value"?: string }` — `key` is trimmed and must not be empty; `value` defaults to `""`.
- **201** the stored `Element`. Updates `updatedAt`.
- **400** invalid params or body; **404** unknown template; **409** `Element with key "<key>" already exists`; **413** body too large.

### `PATCH /templates/:templateId/elements/:key`

- **Body:** `{ "title"?: string, "value"?: string }` — at least one of the two is required.
- **204** no content. Updates `updatedAt`.
- **400** invalid params or body; **404** unknown template, or `Element with key "<key>" not found`.

### `DELETE /templates/:templateId/elements/:key`

- **204** no content. Updates `updatedAt`.
- **400** invalid params; **404** unknown template or element.

## Generate

Source: `src/modules/generate/`. Mounted at `/templates/:templateId/generate`.

### `POST /templates/:templateId/generate`

Renders the template's tree to HTML (each child's `title` placeholder inside its parent's `value` is replaced with the child's rendered value) and writes it atomically to `<PUBLIC_DIR>/generated/<templateId>.html`. No body.

- **200** `{ "url": "http://<host>/generated/<templateId>.html" }`, built from the request's protocol and `Host` header. The file is served as `text/html`.
- **400** invalid `templateId`; **404** unknown template; **422** `TREE_EMPTY` when the tree has no root node.

## Send and sent emails

Source: `src/modules/sent-emails/`. **Sending does not deliver email yet:** it renders the template and stores a log entry with `status: "logged"`.

### `POST /templates/:templateId/send`

- **Body:** `{ "to": string[], "subject": string }` — `to` has 1–50 valid email addresses; `subject` is trimmed, 1–300 characters.
- **201** `SentEmailSummary` of the new log entry (`id` is a UUID, `templateName` is the template's name at that moment, `html` is stored but not returned).
- **400** invalid `templateId` or body; **404** unknown template; **413** body too large; **422** `TREE_EMPTY`.

### `GET /sent-emails`

- **200** `SentEmailSummary[]`, newest first (`createdAt` descending). Entries stay after their template is deleted.

### `GET /sent-emails/:id`

- **Params:** `id` — trimmed, must not be empty.
- **200** `SentEmail`, including `html`.
- **400** empty `id`; **404** `Sent email "<id>" not found`.

## Environment variables

Validated by `src/config/env.ts` with zod. An invalid value stops the server at startup with `ConfigError: Invalid environment configuration: <VAR>: <reason>`. `.env.example` lists the same variables. `DB_FILE` and `PUBLIC_DIR` are resolved to absolute paths.

| Variable      | Default       | Accepted values                                              | Effect                                                                            |
| ------------- | ------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `NODE_ENV`    | `development` | `development`, `production`, `test`                          | `development` adds pretty logs (pino-pretty) and the stack trace to 500 responses |
| `PORT`        | `9000`        | integer 1–65535                                              | HTTP port                                                                         |
| `DB_FILE`     | `./db.json`   | non-empty path                                               | JSON storage file                                                                 |
| `PUBLIC_DIR`  | `./public`    | non-empty path                                               | Static files directory; generated templates go to `<PUBLIC_DIR>/generated`        |
| `CORS_ORIGIN` | `*`           | non-empty string                                             | `*` allows any origin; otherwise a comma-separated list of allowed origins        |
| `BODY_LIMIT`  | `50mb`        | non-empty string                                             | Maximum JSON body size; larger bodies get 413 `PAYLOAD_TOO_LARGE`                 |
| `LOG_LEVEL`   | `info`        | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | pino log level                                                                    |

Docker defaults (production image): `NODE_ENV=production`, `PORT=9000`, `DB_FILE=/app/data/db.json`, `PUBLIC_DIR=/app/public`. On `SIGTERM`/`SIGINT` the server stops accepting connections and exits, forcing exit after 10 seconds.
