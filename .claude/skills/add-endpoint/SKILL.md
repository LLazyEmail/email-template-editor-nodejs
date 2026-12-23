---
name: add-endpoint
description: "Add or change a REST endpoint of the email template editor API. Use when adding a route, changing a request or response shape, or adding a feature module under src/modules."
---

# Add or change an endpoint

Follow the layers in order. Look at `src/modules/elements/` as the reference module.

1. **Schema** — `src/modules/<m>/<m>.schemas.ts`: zod schemas for the body and path params, plus `z.infer` types. Trim and require keys (`z.string().trim().min(1)`).
2. **Service** — `<m>.service.ts`: the business rule. Read and write through the repositories in `src/storage/repositories.ts` (`templates.get(id)`, `templates.update(id, (template) => …)`, `sentEmails.add(entry)`), never through Drizzle directly. Throw `NotFoundError`, `ConflictError` or `AppError(status, "CODE", message)`; never touch `req`/`res`. A throw inside `update`'s callback rolls the change back.
3. **Controller** — `<m>.controller.ts`: arrow-function methods that read the validated `req`, call the service and set the status (`201` + body for create, `204` for update/delete).
4. **Router** — `<m>.router.ts`: `validate({ body, params })` before the controller method.
   - Template-scoped route (under `/templates/:templateId`): `Router({ mergeParams: true })`, validate `templateParamsSchema` (or a schema that extends it) on every route, and in the service change the template inside `templates.update(templateId, …)` and call `touch(template)` after changing it.
5. **Wire it** — new module: construct it in `src/routes.ts` (template-scoped routers mount at `/templates/:templateId/<m>`).
   - Access: a route under `/workspaces/:workspaceId`, `/templates/:templateId` or `/sent-emails/:id` is already limited to the workspace's members. For anything else, add a check like those in `src/modules/workspaces/access.ts`. Mount it below `router.use(signedIn)`.
   - New data: add a table or column to `src/storage/schema.ts`, run `npm run db:generate` and commit the migration in `drizzle/`; add a method to the repository interface and to `pg-repositories.ts` (with a test in `pg-repositories.test.ts`).
6. **Contract** — add the operation to `buildOpenApiDocument()` in `src/openapi.ts` (register new named schemas in `components`; path params via `templateIdParam`, `keyParam()` or `idParam()`), then `npm run openapi` to regenerate `openapi.json`. A route that works without a session needs `...PUBLIC`.
7. **Tests**
   - HTTP: `test/app.test.ts` with Supertest — success status and body, 400 for invalid input, 404/409 where they apply (template-scoped routes: add them to the "unknown template" table), and that the stored data changed as expected (read it back with `templates.get()` / `sentEmails.get()`). The database is PGlite, emptied before each test; the seed is one template `t1` (`T1 = "/templates/t1"`) in Ada's workspace; `as(app)` sends requests as Ada.
   - Access: add the route to the "outside the workspace everything looks missing" table in `test/auth.test.ts`.
   - Pure logic (helpers): `*.test.ts` next to the code.
   - `test/openapi.test.ts` fails until `openapi.json` is regenerated, catches documented routes that do not exist, and catches routes missing from `buildOpenApiDocument()`.
8. **Docs** — the endpoint table in `README.md`.
9. **Frontend** — if the shape or path changed, the frontend's `src/api/main.ts` and `main.types.ts` need a matching PR in `email-template-editor-reactjs`.

## Check

```bash
npm run lint && npm run typecheck && npm run format:check && npm test && npm run build
```
