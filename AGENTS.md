# AI Agent Guide — email-template-editor-nodejs

> **Audience:** AI coding agents (Claude Code, Cursor, Copilot, Codex) and people working on this repository.
> **Purpose:** enough context to make safe, consistent changes without rediscovering the layout.

REST API for the [email template editor](https://github.com/LLazyEmail/email-template-editor-reactjs). Users sign in and work in workspaces. It stores email templates (each with its own tree of template parts and its own library of reusable elements), renders a template into one HTML email and keeps a log of sent emails (logged only; nothing is delivered yet). Read [`README.md`](README.md) for configuration, the endpoint table and Docker.

**Stack:** Node 24 (`.nvmrc`), TypeScript 6 (strict, ESM, `NodeNext`), Express 5, zod 4, pino, Postgres + Drizzle ORM, Vitest + Supertest + PGlite, ESLint 10 + typescript-eslint, Prettier.

## Commands

```bash
docker compose up -d postgres   # local Postgres; then export DATABASE_URL (see README)
npm run dev          # http://localhost:9000, hot reload (tsx); applies migrations on startup
npm run lint         # ESLint
npm run typecheck    # tsc --noEmit
npm run format       # Prettier (format:check runs in CI)
npm test             # unit + HTTP integration tests
npm run build        # compile to dist/
npm run openapi      # regenerate openapi.json after changing a route or schema
npm run db:generate  # write a migration to drizzle/ after changing src/storage/schema.ts
npm run db:import-json -- ./db.json   # import the old file storage (idempotent)
npm run db:assign-workspace           # list workspaces; `-- <id>` moves rows without a workspace there
npm run user:set-password -- <email>  # new password from stdin, signs the user out everywhere
```

## Architecture

```
request → helmet → cors → request-id → pino-http → trusted-origin → json → static
        → access      src/routes.ts                      requireUser, then membership of the workspace
        → router      src/modules/<m>/<m>.router.ts      routes + validate({ body, params }) with zod
        → controller  src/modules/<m>/<m>.controller.ts  HTTP only: read req, write res
        → service     src/modules/<m>/<m>.service.ts     business rules, throws AppError
        → repository  src/storage/repositories.ts        interfaces; pg-repositories.ts (Postgres, Drizzle)
        → not-found → error-handler                      one JSON error shape for everything
```

- `src/routes.ts` is the composition root: it wires repositories → services → controllers → routers and serves `/health` and `/openapi.json`.
- `src/server.ts` connects to `DATABASE_URL` (`src/storage/database.ts`), applies the migrations in `drizzle/` and only then listens.
- `src/openapi.ts` builds the OpenAPI 3.1 document from the same zod schemas the routers use.
- `src/config/env.ts` validates environment variables with zod; invalid config stops the server at startup.

## Data and modules

- Postgres tables (`src/storage/schema.ts`): `users`, `sessions`, `workspaces`, `workspace_members`, `templates` (one row per template; `tree` and `elements` are `jsonb`) and `sent_emails` (no foreign key to `templates`: entries outlive the template). The last two have a `workspace_id` (null: assigned to none, invisible to everyone) and an identity column `seq` that breaks ties between equal timestamps. Types in `src/storage/db.types.ts`: a `Template` is `{ id, workspaceId, name, tree, elements, createdAt, updatedAt }`.
- `db.json` is sample data and the format of the old file storage. `npm run db:import-json` loads it (`src/storage/json-import.ts`; `normalize()` also turns the v2 `recipeTemplate` into one "Default template").
- Modules: `auth`, `workspaces`, `templates` (CRUD), `tree`, `elements`, `generate` and `sent-emails`.
- Template-scoped routers (`tree`, `elements`, `generate`, the `send` router of `sent-emails`) are mounted under `/templates/:templateId/...` in `src/routes.ts`. They use `Router({ mergeParams: true })` and validate `templateId` with `templateParamsSchema` (extend it for routes with more params, e.g. `nodeParamsSchema`).
- Services read a template with `templates.get(templateId)` and change it with `templates.update(templateId, (template) => { … })`; both throw 404 NOT_FOUND for an unknown id. `update` runs in a transaction with the row locked, and a throw inside the callback rolls it back. Call `touch(template)` (`src/modules/templates/templates.helpers.ts`) after every change to a template's name, tree or elements. Node and element keys are unique within a template.
- `generate` writes no files: it returns `/generated/<templateId>.html`, which renders the template's current tree from the database on every request. `PUBLIC_DIR` only holds static examples. Sent-email entries keep a snapshot of the HTML and the template name and survive template deletion.

## Authentication and access

- `src/routes.ts` mounts the public routes (`/health`, `/openapi.json`, `/auth`, `/generated`) first and then `requireUser`, so **a new route needs a session by default**. Do not mount anything public below that line, or anything private above it.
- Access is checked once per prefix: `/workspaces/:workspaceId`, `/templates/:templateId` and `/sent-emails/:id` (`src/modules/workspaces/access.ts`). Routes below them are covered; services do not check again. A route with another kind of id needs its own check. Admin-only routes add `requireWorkspaceRole(workspaces, "admin")`.
- Outsiders get the same 404 as for something that does not exist; 403 is for members who are not admins.
- `currentUser(req)` is the signed-in user.
- Sessions: a random token in an `HttpOnly`, `SameSite=Lax` cookie; the database has only its hash. Passwords: scrypt (`src/modules/auth/password.ts`). Never log or return either.
- `/generated/:templateId.html` is user-written HTML on the API's own origin. Its `Content-Security-Policy: sandbox` keeps scripts in it from using the visitor's session: do not remove it, and do not add `allow-scripts` or `allow-same-origin`.
- `CORS_ORIGIN` is an explicit list; changes from other origins are refused (`trusted-origin.ts`).

## API contract

- **Source of truth:** [`openapi.json`](openapi.json), generated from the zod schemas and served at `GET /openapi.json`. `test/openapi.test.ts` fails if the committed file is stale, documents a route the app does not have, or misses a route the app has, or marks the wrong routes as public.
- The frontend's request types (`src/api/main.types.ts` in the frontend repo) must match it. A breaking change here needs a matching frontend PR.
- [`docs/api.md`](docs/api.md) is the human-readable reference: every route with path params, bodies, status codes, error codes and the environment variables. Update it together with `openapi.json` when a route or schema changes.
- Errors are always `{ error: { code, message, details?, requestId } }` (see `src/common/middleware/error-handler.ts`).
- Keys in paths are URL-encoded by the client.

## Rules

- Validate every body and path parameter with a zod schema in `<module>.schemas.ts` through `validate()`. Controllers trust `req.body` / `req.params` after that.
- Services throw `AppError` subclasses (`ValidationError`, `NotFoundError`, `ConflictError`, or `AppError(status, CODE, message)`); never write responses from a service.
- Persistence only through the repository interfaces (`src/storage/repositories.ts`); services never import Drizzle. Schema changes: edit `src/storage/schema.ts`, run `npm run db:generate`, commit the migration in `drizzle/` (never edit an applied migration).
- No `console.*` (ESLint `no-console`); log with the request logger `req.log` or the injected `logger`.
- ESM with `.js` extensions in relative imports (`NodeNext`). `import type` for types (`consistent-type-imports`).
- Tests: HTTP behavior in `test/*.test.ts` with Supertest against `createApp()` and repositories over PGlite (`createTestDb()` from `test/helpers/db.ts`: one per file, `reset()` before each test); pure logic next to the code (`*.test.ts`). Tests never need a Postgres server. `test/helpers/users.ts`: `seedWorkspace()` creates Ada (admin of `WORKSPACE_ID`) and Eve (in no workspace), `as(app, EVE)` sends requests as one of them.
- Keep `README.md`'s endpoint table in sync with `openapi.json`.

## Agent tooling

- `.claude/settings.json`: common checks run without a prompt; `.env` is not readable. Personal overrides go to `.claude/settings.local.json` (git-ignored).
- PostToolUse hook `.claude/hooks/format-and-lint.sh`: Prettier and `eslint --fix` after each edit; remaining ESLint errors go back to the agent.
- Skill `add-endpoint`: the full checklist for a new or changed route.

## Workflow

1. Branch from `main`. One concern per PR.
2. Make the change and add or update tests.
3. `npm run lint && npm run typecheck && npm run format:check && npm test && npm run build`; `npm run openapi` if routes or schemas changed.
4. Open a PR using `.github/pull_request_template.md`.

## Things to avoid

- Do not commit `.env` or real data in `db.json` (it is sample data for `npm run db:import-json`).
- Do not add routes without schemas, tests and an `openapi.json` update.
- Do not change the error shape or route paths without a matching frontend change.
- Do not upgrade to TypeScript 7 yet: typescript-eslint does not support it. Renovate (`renovate.json`) holds `typescript` at `<7` and `@types/node` at the `.nvmrc` major.
