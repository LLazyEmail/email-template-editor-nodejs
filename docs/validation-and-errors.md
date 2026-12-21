# Validation and errors

This document describes how the API validates incoming requests and what error responses it
returns. It is based on the code in `src/` as of this writing. For the list of endpoints and their
request/response bodies, see the HTTP API reference (`docs/api.md`, if present) and the OpenAPI
document served at `GET /openapi.json`.

## Request pipeline

`createApp()` in `src/app.ts` wires the middleware in this order:

1. `helmet` security headers and `cors` (`X-Powered-By` is disabled).
2. `requestId()` sets `req.id` and echoes it in the `X-Request-Id` response header.
3. `pino-http` request logging (requests to `/health` are not logged).
4. `express.json({ limit: BODY_LIMIT })` parses JSON bodies (default limit `50mb`).
5. `express.static(PUBLIC_DIR)` serves files from the public directory.
6. The feature routes from `src/routes.ts`.
7. `notFound()` turns anything unmatched into a 404 `NOT_FOUND`.
8. `errorHandler()` converts every error into the JSON error shape below.

Route handlers therefore only run after body parsing, and validation runs before any service code.

## Error response shape

Every error response is JSON of this shape (`src/common/middleware/error-handler.ts`):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "location": "body", "path": "name", "message": "name must not be empty" }],
    "requestId": "5d0c…"
  }
}
```

- `details` is only present when the error carries details. For `VALIDATION_ERROR` it is an array of
  `{ location, path, message }`, where `location` is `params` or `body` and `path` is the dotted
  field path (`treeData.0.children.1.key`). An empty `path` means the problem is the value itself
  (for example the body is an array, or a patch has no fields).
- `requestId` matches the `X-Request-Id` response header, which helps correlate a client error with
  the server logs.
- Errors with status 500 or higher are logged at `error` level, others at `warn`.
- In `NODE_ENV=development`, 500 responses include `details: { stack }`. In other environments the
  message is always `Internal server error` and no internals are exposed.

## Status codes and error codes

| Status | `code`              | When                                                                                                                                                                                                |
| ------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`  | A path parameter or JSON body fails its zod schema.                                                                                                                                                 |
| 400    | `INVALID_JSON`      | The body is not valid JSON, or is a JSON primitive (`null`, a number, a string, `true`/`false`). The JSON parser runs in strict mode, which only accepts objects and arrays.                        |
| 400    | `BAD_REQUEST`       | Another client error raised by body-parser or the router with a 4xx status, e.g. an undecodable body, or a malformed percent-escape in a path parameter (`Malformed URL encoding in request path`). |
| 404    | `NOT_FOUND`         | Unknown template (`Template "<id>" not found`), tree node, parent node, element or sent email; or an unknown route/method (`Route <METHOD> <path> not found`), including missing static files.      |
| 409    | `CONFLICT`          | Duplicate element key, duplicate tree node key, or a node added with a key that already exists in the template.                                                                                     |
| 413    | `PAYLOAD_TOO_LARGE` | The body is larger than `BODY_LIMIT`.                                                                                                                                                               |
| 415    | `BAD_REQUEST`       | Unsupported JSON charset (e.g. `unsupported charset "ISO-8859-1"`) or unsupported `Content-Encoding` (e.g. `unsupported content encoding "compress"`).                                              |
| 422    | `TREE_EMPTY`        | Generating or sending a template whose tree is empty (`Template tree is empty, add a root element first`).                                                                                          |
| 500    | `INTERNAL_ERROR`    | Anything unexpected, e.g. a storage failure.                                                                                                                                                        |

These 415 errors keep the code `BAD_REQUEST`, because they go through the
generic 4xx branch of the error handler.

### Malformed URL encoding

When a path parameter contains an invalid percent-escape (for example `/templates/%E0%A4%A` or
`/templates/t1/tree/nodes/%ZZ`), the router throws a `URIError` with `status = 400` but without
`expose`. The error handler maps it explicitly to 400 `BAD_REQUEST` with the message
`Malformed URL encoding in request path`. Before this change it fell through to 500
`INTERNAL_ERROR` and was logged as an unhandled error, even though the request was malformed by
the client.

## Request ids

`src/common/middleware/request-id.ts` reuses an incoming `X-Request-Id` only if it matches
`/^[\w.-]{1,128}$/` (letters, digits, `_`, `.`, `-`, 1–128 characters). Otherwise a new UUID is
generated. The chosen id is always sent back in the `X-Request-Id` header, which CORS exposes.

## Body parsing edge cases

- Only `application/json` (optionally with `charset=utf-8`, case-insensitive) is parsed. A body sent
  with another content type, such as `text/plain` or `application/vnd.api+json`, is ignored, so
  `req.body` is empty and required fields are reported as missing (`VALIDATION_ERROR`).
- An empty body with `Content-Type: application/json` is treated like a missing body.
- A JSON array is parsed but fails object schemas with `expected object, received array`.
- Unknown properties are stripped by the schemas, so clients cannot set server-owned fields such
  as a template `id`, `tree`, `createdAt`, or the `html` of a sent email.

## Validation rules by resource

Validation is done by the `validate()` middleware (`src/common/middleware/validate.ts`). It checks
`params` first, then `body`, replaces them with the parsed (trimmed, defaulted, stripped) values,
and reports **all** issues from both locations in a single 400 response. A missing `body` or
`params` is validated as `{}`.

### Path parameters

| Parameter                 | Rule                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `templateId`              | `/^[\w-]{1,128}$/`: 1–128 letters, digits, `_` or `-`. Otherwise `templateId must be 1-128 letters, digits, '_' or '-'`. |
| tree node / element `key` | Trimmed, must not be empty (`key must not be empty`).                                                                    |
| sent email `id`           | Trimmed, must not be empty (`id must not be empty`).                                                                     |

### Templates (`src/modules/templates/templates.schemas.ts`)

- `POST /templates` and `PATCH /templates/:templateId`: `name` is a string, trimmed, 1–200
  characters (`name must not be empty` when blank).
- Operating on a well-formed but unknown id returns 404 `NOT_FOUND`.

### Tree (`src/modules/tree/tree.schemas.ts`)

- A node has `key` (trimmed, non-empty), `title` (string, required), `value` (string, defaults to
  `""`) and optional `children` (array of nodes, validated recursively). Unknown node properties
  are stripped.
- `PUT /templates/:templateId/tree`: `{ treeData: Node[] }`. Duplicate keys anywhere in the tree
  return 409 `Duplicate tree node key "<key>"`.
- `POST /templates/:templateId/tree/nodes`: `{ parentKey, item }`. 404 if the parent does not
  exist; 409 if `item` or any of its descendants repeats a key already in the tree, or repeats a
  key inside itself.
- `PATCH /templates/:templateId/tree/nodes/:key`: optional `title` and/or `value`; at least one is
  required (`At least one of title or value is required`). Empty strings are accepted.
- `DELETE /templates/:templateId/tree/nodes/:key`: 404 if the node does not exist.

### Elements (`src/modules/elements/elements.schemas.ts`)

- `POST`: `key` (trimmed, non-empty), `title` (string, required), `value` (string, defaults to
  `""`). A key that already exists in the template, including one that only differs by surrounding
  whitespace, returns 409 `Element with key "<key>" already exists`.
- `PATCH /:key`: optional `title` and/or `value`, at least one required. The key itself cannot be
  changed; a `key` in the body is stripped.
- 404 `Element with key "<key>" not found` for unknown keys.

### Sent emails (`src/modules/sent-emails/sent-emails.schemas.ts`)

- `POST /templates/:templateId/send`: `to` is an array of 1–50 email addresses
  (`At least one recipient is required`, `At most 50 recipients`, `Invalid email address` per
  index, e.g. `to.1`). Addresses are not trimmed, and duplicates are kept. `subject` is trimmed,
  1–300 characters.
- Validation runs before the template lookup, so an invalid body for an unknown template returns
  400, not 404.
- Sending renders the tree, so an empty tree returns 422 `TREE_EMPTY` and nothing is logged.
- The response is a summary without `html`; `GET /sent-emails/:id` returns the entry with `html`.

## Routing edge cases

- Routes are matched case-insensitively, and a trailing slash is ignored (`/TEMPLATES/` works).
- Query parameters are not validated or used; unknown ones are ignored.
- A known path with an unsupported method (e.g. `PUT /templates`) is a 404 `NOT_FOUND` naming the
  method and path, not a 405.
- `HEAD /health` is answered with 200, like `GET`.

## Order of checks

For a typical write the checks happen in this order:

1. Body parsing (size, encoding, JSON syntax) → 413 / 415 / 400.
2. Path decoding by the router → 400 for malformed escapes.
3. Schema validation of params and body → 400 `VALIDATION_ERROR`.
4. Service lookups and invariants → 404 `NOT_FOUND`, 409 `CONFLICT`, 422 `TREE_EMPTY`.

Failed writes never change `db.json`: `JsonFileStore.update()` only saves after the mutator
returns, and updates are serialized.

## Tests

`test/validation-and-errors.test.ts` covers the behaviours described here: body parsing edge
cases, malformed URL escapes, routing edge cases, and validation/not-found/conflict details for
templates, trees, elements and sent emails.
