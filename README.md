# email-template-editor-nodejs

REST API for the [LLazyEmail email template editor](https://github.com/LLazyEmail/email-template-editor-reactjs).
Users sign in and share templates in workspaces. It stores email templates (each one a tree of template parts plus its own library of reusable elements), renders a template into a single HTML email and keeps a log of sent emails.

Stack: Node 24, TypeScript (strict), Express 5, zod, pino, Postgres + Drizzle ORM, Vitest + Supertest (+ PGlite).

## Quick start

```bash
npm install
docker compose up -d postgres          # Postgres 17 on localhost:5432
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/email_editor
npm run dev                            # http://localhost:9000, hot reload, pretty logs
```

Optional sample template: register in the frontend and create a workspace first, then

```bash
npm run db:import-json -- ./db.json
npm run db:assign-workspace                    # prints the workspace ids
npm run db:assign-workspace -- <workspaceId>
```

Instead of `export`, you can put `DATABASE_URL` (and the other variables below) in a `.env` file: `npm run dev`, `npm start`, `npm run db:import-json` and drizzle-kit read it when it exists. Running the API inside a dev container with Postgres on the host? Use `host.containers.internal` (Podman) or `host.docker.internal` (Docker) instead of `localhost`.

The server applies pending migrations on startup. Tests do not need Postgres: they run on [PGlite](https://pglite.dev) (Postgres compiled to WebAssembly, in-process).

| Script                                 | What it does                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                          | Run from sources with hot reload (`tsx`)                                                                           |
| `npm run build`                        | Compile to `dist/`                                                                                                 |
| `npm start`                            | Run the compiled server (`dist/server.js`)                                                                         |
| `npm test`                             | Unit + HTTP integration tests (Vitest)                                                                             |
| `npm run typecheck`                    | `tsc --noEmit`                                                                                                     |
| `npm run lint`                         | ESLint                                                                                                             |
| `npm run format`                       | Prettier (`format:check` is used in CI)                                                                            |
| `npm run openapi`                      | Regenerate `openapi.json` from the schemas                                                                         |
| `npm run db:generate`                  | Write a SQL migration to `drizzle/` after changing `src/storage/schema.ts`                                         |
| `npm run db:migrate`                   | Apply pending migrations to `DATABASE_URL` (the server also does it on startup)                                    |
| `npm run db:import-json -- <file>`     | Import a `db.json` from the old file storage (safe to run again)                                                   |
| `npm run db:assign-workspace`          | List the workspaces and count the templates and sent emails without one; with `-- <workspaceId>`, move those there |
| `npm run user:set-password -- <email>` | Set a new password (read from stdin) for a user who lost theirs, and sign them out everywhere                      |

## Architecture

```
HTTP request
  → middleware: helmet → cors → request-id → pino-http → origin check → json body → static files
  → access        (src/routes.ts)                  session, then membership of the workspace
  → router        (src/modules/*/*.router.ts)      routes + zod validation
  → controller    (src/modules/*/*.controller.ts)  HTTP only: read req, write res
  → service       (src/modules/*/*.service.ts)     business rules, throws AppError
  → repositories  (src/storage/repositories.ts)    one interface per kind of data
                   └ pg-repositories.ts            Postgres via Drizzle; one row per template
  → not-found → error-handler                      one JSON error format for everything
```

```
src/
  server.ts            bootstrap, graceful shutdown (SIGTERM/SIGINT)
  app.ts               createApp({ config, logger, ...repositories }): middleware chain
  routes.ts            composition root: repositories → services → controllers → routers
  config/env.ts        environment variables, validated with zod
  common/              errors, logger, middleware (request-id, validate, not-found, error-handler)
  storage/             repository interfaces, Drizzle schema, Postgres repositories, db.json import
  modules/
    auth/              accounts, password hashing, sessions (requireUser)
    workspaces/        workspaces and members; access.ts: who may use what
    templates/         templates CRUD + touch()/toSummary() used by the template-scoped modules
    tree/              a template's tree CRUD
    elements/          a template's reusable elements CRUD
    generate/          tree → HTML rendering, GET /generated/:templateId.html
    sent-emails/       "send" (log only, no delivery yet) and the sent-emails log
drizzle/               SQL migrations (generated by drizzle-kit, applied on startup)
scripts/               openapi.json writer, db.json import, assign-workspace, set-password
test/                  HTTP integration tests + fixtures; helpers/db.ts (PGlite test database)
```

Dependencies are passed through constructors and wired in `routes.ts`, so every layer can be tested in isolation.

### Storage

Postgres, through [Drizzle ORM](https://orm.drizzle.team) (`src/storage/schema.ts`):

- `users`, `sessions`, `workspaces`, `workspace_members`: accounts and who works where. Passwords are stored as scrypt hashes and session tokens as SHA-256 hashes.
- `templates`: one row per template; the tree and elements are `jsonb` columns, the same shape as in the API.
- `sent_emails`: the log, with a snapshot of the HTML. `template_id` has no foreign key, so entries outlive their template.
- Both have a `workspace_id`; deleting a workspace deletes its templates and sent emails. It is null for rows from before v4 and for imported ones: nobody can see those until `npm run db:assign-workspace` gives them a workspace.

Each request reads or writes one row, so the API is stateless and can run as several instances. A change to a template runs in a transaction that locks its row (`SELECT … FOR UPDATE`): concurrent changes to one template never lose writes, and a failed change writes nothing. `templates` and `sent_emails` have an identity column `seq` that orders rows with equal timestamps.

To change the schema: edit `src/storage/schema.ts`, run `npm run db:generate` and commit the new file in `drizzle/`.

## Configuration

| Variable               | Default                            | Description                                                                                                                                          |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                 | `9000`                             | HTTP port                                                                                                                                            |
| `DATABASE_URL`         | – (required)                       | Postgres connection string, e.g. `postgres://postgres:postgres@localhost:5432/email_editor`                                                          |
| `PUBLIC_DIR`           | `./public`                         | Static example files (nothing is written there)                                                                                                      |
| `CORS_ORIGIN`          | `http://localhost:3000`            | Comma-separated origins of the frontend, exactly as in the browser's address bar, without a path or trailing slash. `*` is not possible with cookies |
| `REGISTRATION_ENABLED` | `true`                             | `false` closes `POST /auth/register`; existing users can still sign in                                                                               |
| `COOKIE_SECURE`        | `true` in production, else `false` | Send the session cookie over HTTPS only. Set `false` only when the API is served over plain HTTP                                                     |
| `TRUST_PROXY`          | `0`                                | Number of reverse proxies in front of the API. Needed for correct client addresses (rate limits) and `https` links                                   |
| `BODY_LIMIT`           | `50mb`                             | Max JSON body size                                                                                                                                   |
| `LOG_LEVEL`            | `info`                             | `fatal` … `trace`, or `silent`                                                                                                                       |
| `NODE_ENV`             | `development`                      | `development` enables pretty logs and stack traces in 500 errors                                                                                     |

Invalid values stop the server at startup with a clear message.

## API

The machine-readable contract is [`openapi.json`](openapi.json) (OpenAPI 3.1, generated from the zod schemas, also served at `GET /openapi.json`). Agents and contributors: see [`AGENTS.md`](AGENTS.md).

### Accounts and access

`POST /auth/register` and `POST /auth/login` start a session: an `HttpOnly`, `SameSite=Lax` cookie named `session`, valid for 30 days. Browsers must send requests with credentials, and the frontend must be on the same site as the API (same host, or subdomains of one domain). With curl:

```bash
curl -c jar -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada","password":"correct horse"}' localhost:9000/auth/register
curl -b jar localhost:9000/workspaces
```

Every route needs a session, except `/health`, `/openapi.json`, `/auth/register`, `/auth/login`, `/auth/logout`, the generated HTML and the static examples.

Templates and sent emails belong to a workspace. Whoever creates a workspace is its **admin**; people the admin adds are **members**.

|                                                           | Member | Admin |
| --------------------------------------------------------- | ------ | ----- |
| Read, create, change, delete, generate and send templates | yes    | yes   |
| Read the sent-emails log and the member list              | yes    | yes   |
| Add and remove members, rename and delete the workspace   | no     | yes   |
| Leave the workspace                                       | yes    | no    |

For everyone else a workspace and everything in it answers 404, as if it did not exist. Roles are checked on every request, so removing a member takes effect at once.

Email addresses are not verified and there is no reset by email, because the API cannot deliver email yet. Check with a person which address they registered before adding them.

Failed logins (20 in 15 minutes) and registrations (20 an hour) are limited per client address, adding members (30 in 15 minutes) per user. Each API instance counts for itself.

### Endpoints

| Method | Path                                       | Body                        | Success                     | Errors                  |
| ------ | ------------------------------------------ | --------------------------- | --------------------------- | ----------------------- |
| GET    | `/health`                                  | –                           | 200 `{ "status": "ok" }`    |                         |
| POST   | `/auth/register`                           | `{ email, name, password }` | 201 `User` + cookie         | 400, 403, 409, 429      |
| POST   | `/auth/login`                              | `{ email, password }`       | 200 `User` + cookie         | 400, 401, 429           |
| POST   | `/auth/logout`                             | –                           | 204                         |                         |
| GET    | `/auth/me`                                 | –                           | 200 `User`                  | 401                     |
| GET    | `/workspaces`                              | –                           | 200 `Workspace[]`           |                         |
| POST   | `/workspaces`                              | `{ name }`                  | 201 `Workspace`             | 400                     |
| PATCH  | `/workspaces/:workspaceId`                 | `{ name }`                  | 204                         | 400, 403, 404           |
| DELETE | `/workspaces/:workspaceId`                 | –                           | 204                         | 400, 403, 404           |
| GET    | `/workspaces/:workspaceId/members`         | –                           | 200 `WorkspaceMember[]`     | 400, 404                |
| POST   | `/workspaces/:workspaceId/members`         | `{ email }`                 | 201 `WorkspaceMember`       | 400, 403, 404, 409, 429 |
| DELETE | `/workspaces/:workspaceId/members/:userId` | –                           | 204                         | 400, 403, 404, 409      |
| GET    | `/workspaces/:workspaceId/templates`       | –                           | 200 `TemplateSummary[]`     | 400, 404                |
| POST   | `/workspaces/:workspaceId/templates`       | `{ name }`                  | 201 `TemplateSummary`       | 400, 404                |
| GET    | `/workspaces/:workspaceId/sent-emails`     | –                           | 200 `SentEmailSummary[]`    | 400, 404                |
| GET    | `/templates/:templateId`                   | –                           | 200 `TemplateSummary`       | 400, 404                |
| PATCH  | `/templates/:templateId`                   | `{ name }`                  | 204                         | 400, 404                |
| DELETE | `/templates/:templateId`                   | –                           | 204                         | 400, 404                |
| GET    | `/templates/:templateId/tree`              | –                           | 200 `TreeNode[]`            | 400, 404                |
| PUT    | `/templates/:templateId/tree`              | `{ treeData: TreeNode[] }`  | 204                         | 400, 404, 409           |
| POST   | `/templates/:templateId/tree/nodes`        | `{ parentKey, item }`       | 201 `TreeNode`              | 400, 404, 409           |
| PATCH  | `/templates/:templateId/tree/nodes/:key`   | `{ title?, value? }`        | 204                         | 400, 404                |
| DELETE | `/templates/:templateId/tree/nodes/:key`   | –                           | 204                         | 400, 404                |
| GET    | `/templates/:templateId/elements`          | –                           | 200 `Element[]`             | 400, 404                |
| POST   | `/templates/:templateId/elements`          | `{ key, title, value }`     | 201 `Element`               | 400, 404, 409           |
| PATCH  | `/templates/:templateId/elements/:key`     | `{ title?, value? }`        | 204                         | 400, 404                |
| DELETE | `/templates/:templateId/elements/:key`     | –                           | 204                         | 400, 404                |
| POST   | `/templates/:templateId/generate`          | –                           | 200 `{ "url": "http://…" }` | 400, 404, 422           |
| GET    | `/generated/:templateId.html`              | –                           | 200 HTML                    | 400, 404, 422           |
| POST   | `/templates/:templateId/send`              | `{ to: string[], subject }` | 201 `SentEmailSummary`      | 400, 404, 422           |
| GET    | `/sent-emails/:id`                         | –                           | 200 `SentEmail`             | 400, 404                |

Not listed: routes that need a session also answer 401 without one, and changes sent by a page of another origin than `CORS_ORIGIN` answer 403.

All values are strings (or arrays of strings); timestamps are ISO 8601.

- `User` is `{ id, email, name }`. Emails are stored in lowercase; passwords have 8–128 characters.
- `Workspace` is `{ id, name, role, createdAt }`, where `role` is the caller's: `"admin"` or `"member"`. `WorkspaceMember` is `{ userId, name, email, role, joinedAt }`.

- `TemplateSummary` is `{ id, workspaceId, name, createdAt, updatedAt }`. The list returns the most recently changed first; any change to a template's name, tree or elements updates `updatedAt`. Template names are 1–200 characters.
- `TreeNode` is `{ key, title, value, children?: TreeNode[] }` and `Element` is `{ key, title, value }`. Node and element keys are unique within a template; two templates can use the same keys.
- `SentEmailSummary` is `{ id, templateId, templateName, to, subject, status: "logged", createdAt }`; `SentEmail` adds `html`.

Template ids are generated by the server (`[A-Za-z0-9_-]`, up to 128 characters; anything else is a 400). Element and node keys in paths must be URL-encoded.

`POST /templates/:templateId/generate` checks that the tree renders (each child's `title` placeholder inside its parent's `value` is replaced with the child's rendered value) and returns the URL `/generated/<templateId>.html`. That URL renders the template from the database on every request, so it always shows the current version; nothing is written to disk. It stops working when the template is deleted. **Anyone with the link can open it**, without an account. The page is sandboxed (`Content-Security-Policy: sandbox`), so scripts in a template do not run. Sent emails keep their own snapshot of the HTML.

`POST /templates/:templateId/send` takes 1–50 email addresses in `to` and a 1–300 character `subject`. **It does not deliver anything yet:** it renders the template and stores a log entry with a snapshot of the HTML and `status: "logged"`. `GET /workspaces/:workspaceId/sent-emails` lists entries newest first without the HTML; `GET /sent-emails/:id` includes it. Log entries stay after their template is deleted.

### Errors

Every error uses the same shape. `requestId` matches the `X-Request-Id` response header and the server logs.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      {
        "location": "body",
        "path": "title",
        "message": "Invalid input: expected string, received undefined"
      }
    ],
    "requestId": "8d466a15-a7bb-4aa8-8a46-35eb14f97905"
  }
}
```

| Status | `code`                                                                             |
| ------ | ---------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`, `INVALID_JSON`                                                 |
| 401    | `UNAUTHORIZED` (no session), `INVALID_CREDENTIALS` (login)                         |
| 403    | `FORBIDDEN` (admin only), `ORIGIN_NOT_ALLOWED`, `REGISTRATION_DISABLED`            |
| 404    | `NOT_FOUND` (workspace, member, template, node, element, sent email or route)      |
| 409    | `CONFLICT` (duplicate key, email or member), `LAST_ADMIN` (the admin cannot leave) |
| 413    | `PAYLOAD_TOO_LARGE`                                                                |
| 422    | `TREE_EMPTY` (generate or send with an empty tree)                                 |
| 429    | `TOO_MANY_REQUESTS`                                                                |
| 500    | `INTERNAL_ERROR` (details are only logged)                                         |

`USER_NOT_FOUND` (404) means that nobody has registered with the email of the person to add.

### Migrating from v3 to v4

v4 adds accounts and workspaces. Deploy it together with the matching frontend:

1. Set `CORS_ORIGIN` to the frontend's origin; `*` no longer works. Behind a reverse proxy, set `TRUST_PROXY`.
2. Start the server. It adds the new tables; existing templates and sent emails are kept but hidden.
3. Register in the app and create a workspace.
4. Run `npm run db:assign-workspace` to see the workspace's id, then `npm run db:assign-workspace -- <workspaceId>` to move the existing data there.

| v3                 | v4                                         |
| ------------------ | ------------------------------------------ |
| `GET /templates`   | `GET /workspaces/:workspaceId/templates`   |
| `POST /templates`  | `POST /workspaces/:workspaceId/templates`  |
| `GET /sent-emails` | `GET /workspaces/:workspaceId/sent-emails` |

All other paths are unchanged but need a session. Links to generated HTML keep working without one.

### Migrating from v2 to v3

v3 keeps any number of templates. `npm run db:import-json -- ./db.json` also accepts the v2 shape `{ recipeTemplate: { tree, options } }`: the old tree and elements become one template named "Default template". Get its id from `GET /templates`. Each template has its own elements.

### Moving from db.json to Postgres

Data used to live in `db.json` (`DB_FILE`). Import it once; existing ids are skipped, so running the import again adds nothing:

```bash
DATABASE_URL=postgres://… npm run db:import-json -- ./path/to/db.json
```

`DB_FILE` is gone; set `DATABASE_URL`. Generated HTML files in `<PUBLIC_DIR>/generated` are no longer written or needed: `/generated/<templateId>.html` is now served from the database.

| v2                        | v3                                                                |
| ------------------------- | ----------------------------------------------------------------- |
| `GET /tree`               | `GET /templates/:templateId/tree`                                 |
| `PUT /tree`               | `PUT /templates/:templateId/tree`                                 |
| `POST /tree/nodes`        | `POST /templates/:templateId/tree/nodes`                          |
| `PATCH /tree/nodes/:key`  | `PATCH /templates/:templateId/tree/nodes/:key`                    |
| `DELETE /tree/nodes/:key` | `DELETE /templates/:templateId/tree/nodes/:key`                   |
| `GET /elements`           | `GET /templates/:templateId/elements`                             |
| `POST /elements`          | `POST /templates/:templateId/elements`                            |
| `PATCH /elements/:key`    | `PATCH /templates/:templateId/elements/:key`                      |
| `DELETE /elements/:key`   | `DELETE /templates/:templateId/elements/:key`                     |
| `POST /generate`          | `POST /templates/:templateId/generate` (file `<templateId>.html`) |

New in v3: `/templates` CRUD, `POST /templates/:templateId/send`, `GET /sent-emails`, `GET /sent-emails/:id`.

### Migrating from v1 routes

| v1                                 | v2                           |
| ---------------------------------- | ---------------------------- |
| `GET /template-tree`               | `GET /tree`                  |
| `POST /save-template-tree`         | `PUT /tree`                  |
| `POST /add-node-tree`              | `POST /tree/nodes`           |
| `POST /update-node-tree`           | `PATCH /tree/nodes/:key`     |
| `POST /delete-node-tree`           | `DELETE /tree/nodes/:key`    |
| `POST /generate` (returned string) | `POST /generate` → `{ url }` |
| `GET /all-elements`                | `GET /elements`              |
| `POST /add-element`                | `POST /elements`             |
| `PUT /element`                     | `PATCH /elements/:key`       |
| `DELETE /delete-element/:key`      | `DELETE /elements/:key`      |

## Docker

Production image (multi-stage, non-root, healthcheck on `/health`). It holds no data: pass a Postgres `DATABASE_URL`. Migrations run on startup.

```bash
docker build -t email-template-editor-nodejs .
docker run -d -p 9000:9000 -e DATABASE_URL=postgres://user:pass@db-host:5432/email_editor email-template-editor-nodejs
```

### Sample data

The repository's `db.json` (load it with `npm run db:import-json -- ./db.json`) holds one template, "Default template": a complete No More To-Go "Weekly Menu" issue. The sent-emails log is empty.

- **Tree:** the root HTML has three slots (`{{items}}`, `{{items2}}`, `{{items3}}`). Each slot holds a two-column row with two recipe cards, six recipes in total. Each card's `{{link}}`, `{{image}}`, `{{title}}` and `{{subtitle}}` are filled.
- **Elements:** `{{twoBlocks}}` (two-column row), `{{recipeCard}}` (photo, title and subtitle) and `{{textBlock}}` (a paragraph).

Every child's title appears in its parent's HTML, and keys are unique. `POST /templates/:templateId/generate` renders the issue with no placeholders left over.

Development with hot reload (Postgres 17 + the API; data is kept in the `pgdata` volume):

```bash
docker compose up -d
docker compose exec api npm run db:import-json -- ./db.json   # optional: sample data
docker compose logs -f
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and the pull request workflow. This project is licensed under the [ISC License](LICENSE).
