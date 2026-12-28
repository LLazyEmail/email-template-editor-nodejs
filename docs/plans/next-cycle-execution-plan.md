# Next-cycle execution plan

Status: proposed for Arthur's approval. Snapshot taken on 2026-12-29 against `main` at
`5a565c6` (Merge pull request #14, 2026-12-23).

## 1. Current state snapshot

- **Default branch:** `main`. The repository is version 4.0.0 (`package.json`, private), an
  Express 5 REST API on Node 24 with Postgres and Drizzle ORM. #13 moved storage to Postgres and
  #14 added accounts and workspaces.
- **Open work:** five open PRs (#8–#12), no open issues.
- **CI:** the only workflow is `.github/workflows/ci.yml`, which runs on pushes to `main` and on
  pull requests targeting `main`.
  - `build`: `npm ci`, `npm run lint`, `npm run format:check`, `npm run typecheck`,
    `npm test`, `npm run build`.
  - `docker`: builds the `Dockerfile` image without starting it.
  - Workflow permissions are read-only (`contents: read`).
- **Auto-rebase:** none is installed. LLazyEmail repositories standardize on
  `LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml`. For example,
  `LLazyEmail/template-runtime-display` calls it from `.github/workflows/auto-rebase-prs.yml`,
  pinned to `d21107a8e832694916967900df1aedb041fa0e50` (v1.0.0).
- **Other automation:** `renovate.json` configures dependency updates, holds TypeScript below 7,
  and enables automerge for patch updates of dev tooling. The old remote branch
  `origin/renovate/configure` contains only the initial Renovate configuration; `main` already
  has `renovate.json`, so that branch should not be merged.
- **Agent guidance and review:** `AGENTS.md` describes the current v4 architecture.
  `.github/pull_request_template.md` requires a linked PR in `email-template-editor-reactjs` for
  breaking API changes. `.github/CODEOWNERS` requests review from `@vadim9999`.
- **Health:** the latest `main` CI run, for `5a565c6`, succeeded. Locally on Node 24.24.0,
  `npm ci`, lint, format check, typecheck, tests and build all passed: 9 test files, 191 tests.
  Tests use in-memory PGlite (`test/helpers/db.ts`); CI does not run the server against a real
  Postgres instance. `package.json` has no coverage script.
- **Frontend contract:** `openapi.json` defines 32 operations and is byte-identical to
  `src/api/openapi.json` in `LLazyEmail/email-template-editor-reactjs` at `994e05b` (`master`).
  The frontend copies it manually with `npm run api:sync`.
- **Rendering pipeline:** `src/modules/generate/generate-html.ts` renders the tree itself.
  `package.json` does not depend on `@llazyemail/generate-template`. Sent emails are only logged
  with `status: "logged"` (`src/modules/sent-emails/sent-emails.service.ts`).
- **README drift:** the "Migrating from v2 to v3" section still says to get the imported template's
  id from `GET /templates`. In v4 that list is `GET /workspaces/:workspaceId/templates`.

## 2. Open PR merge order and overlap audit

All five PRs target `main`, were opened on 2026-12-19, and are each one commit ahead of and
12 commits behind current `main`. Their recorded `build` and `docker` checks are all successful,
but those runs are from 2026-12-19, before the Postgres and authentication changes. None has a
review.

| PR                                                                                                                                                             | Draft | Recorded CI       | Mergeability        | Files changed                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [#8](https://github.com/LLazyEmail/email-template-editor-nodejs/pull/8) Add CONTRIBUTING.md and ISC LICENSE                                                    | yes   | build ✓, docker ✓ | MERGEABLE / CLEAN   | `CONTRIBUTING.md`, `LICENSE`, `README.md`                                                                                                                                                        |
| [#9](https://github.com/LLazyEmail/email-template-editor-nodejs/pull/9) Add edge-case tests for backend modules, config and storage                            | no    | build ✓, docker ✓ | CONFLICTING / DIRTY | `src/config/env.test.ts`, `src/modules/generate/generate.edge.test.ts`, `src/modules/tree/tree.helpers.edge.test.ts`, `src/storage/json-file-store.normalize.test.ts`, `test/edge-cases.test.ts` |
| [#10](https://github.com/LLazyEmail/email-template-editor-nodejs/pull/10) Add HTTP API reference and link it from AGENTS.md                                    | yes   | build ✓, docker ✓ | MERGEABLE / CLEAN   | `AGENTS.md`, `docs/api.md`                                                                                                                                                                       |
| [#11](https://github.com/LLazyEmail/email-template-editor-nodejs/pull/11) Add architecture docs and end-to-end HTTP smoke tests                                | yes   | build ✓, docker ✓ | MERGEABLE / CLEAN   | `docs/architecture.md`, `test/http-integration-smoke.test.ts`                                                                                                                                    |
| [#12](https://github.com/LLazyEmail/email-template-editor-nodejs/pull/12) Add validation and error docs, edge-case tests, and fix 500 on malformed URL escapes | no    | build ✓, docker ✓ | MERGEABLE / CLEAN   | `docs/validation-and-errors.md`, `src/common/middleware/error-handler.ts`, `test/validation-and-errors.test.ts`                                                                                  |

### Overlap

- No file is changed by more than one open PR. This plan adds only
  `docs/plans/next-cycle-execution-plan.md`, which no open PR touches.
- #9 conflicts with `main`: `src/config/env.test.ts` was added independently on both sides.
- #11 (`docs/architecture.md`) and #12 (`docs/validation-and-errors.md`) refer readers to
  `docs/api.md` from #10, so #10 should land before them.
- #9, #11 and #12 all add HTTP-level tests and need to move to the same v4 test helpers
  (`test/helpers/db.ts` and `test/helpers/users.ts`).

### Local check against current `main`

Each PR was merged locally into `main` and checked. For #9, the conflict markers were left in
place.

| PR  | Result                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #8  | Typecheck, formatting and all 191 tests pass. `CONTRIBUTING.md` still lists `DB_FILE`, which `README.md` says is gone.                                                                                                                                               |
| #9  | Typecheck fails on the conflict markers. 4 of 13 test files fail; 2 tests fail and 195 pass. The two failing tests concern generated file paths. `src/storage/json-file-store.normalize.test.ts` targets the removed JSON file store.                                |
| #10 | Typecheck passes. `docs/api.md` covers 21 routes, documents `DB_FILE`, and does not mention `/auth` or workspaces.                                                                                                                                                   |
| #11 | Typecheck fails: `test/http-integration-smoke.test.ts` imports the removed `src/storage/json-file-store.js` and passes `store` to `AppDeps`. That test file fails to load; the other 191 tests pass. `docs/architecture.md` describes `JsonFileStore`.               |
| #12 | Typecheck fails: `test/validation-and-errors.test.ts` has the same removed import and `store` option, and builds templates without `workspaceId`. That test file fails to load; the other 191 tests pass. `docs/validation-and-errors.md` describes `JsonFileStore`. |

The fix in #12 is still absent from `main`: `src/common/middleware/error-handler.ts` has no
specific handling for a `URIError` with status 400.

### Recommended merge order

Do not merge any of #8–#12 as they stand. Update each one by merging `main` into its branch
(no force-push), correct its content for v4, and wait for fresh green CI. Mark drafts ready before
merging.

1. **This plan PR**, to record the approved sequence.
2. **#12**, first among the existing PRs because it is the only one that fixes production behavior.
   Port its tests and documentation to Postgres and authenticated workspaces.
3. **#8**, after replacing `DB_FILE` in `CONTRIBUTING.md` with `DATABASE_URL`. In the same update,
   correct the stale `GET /templates` sentence in `README.md`, which #8 already edits.
4. **#10**, after rewriting `docs/api.md` for the 32 current operations, sessions and workspaces.
5. **#11**, after #10: rewrite `docs/architecture.md` and port the HTTP smoke tests to PGlite.
6. **#9**, last: resolve `src/config/env.test.ts` by keeping both sets of tests, drop or move the
   tests for the removed JSON store to `src/storage/json-import.ts`, and port the HTTP tests.

## 3. Next-cycle execution milestones

Each item is one draft PR. PRs that share files are sequenced and must carry a "merge after" note
at the top of the description. Run
`npm run lint && npm run typecheck && npm run format:check && npm test && npm run build` for every
PR. Existing content in `README.md` and `AGENTS.md` stays in place; extend or annotate it.

### Milestone 1: clear the open PR queue

1. **M1.1:** Add `.github/workflows/auto-rebase-prs.yml` calling
   `LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml`, pinned to a commit SHA.
   Start with merge-based updates, `report-conflicts: true` and `delegate-bot-rebase: true`, as
   in `template-runtime-display`. Leave force-pushing rebases off by default. This workflow only
   updates branches; it does not fix the outdated tests above.
2. **M1.2:** Update and merge #12, #8, #10, #11 and #9 in the order in section 2. If a PR is too
   outdated to salvage, open a replacement from current `main` that starts with "Supersedes #N"
   and links the original, preserving the original author's credit.

### Milestone 2: server, API and pipeline alignment

1. **M2.1 — Frontend contract drift check:** add a separate workflow,
   `.github/workflows/frontend-contract.yml`, that compares this repository's `openapi.json` with
   `email-template-editor-reactjs` `master:src/api/openapi.json` on a schedule and on manual
   dispatch. A scheduled check avoids blocking a backend PR before the frontend has run
   `npm run api:sync`.
2. **M2.2 — Shared rendering fixtures:** add `test/render-parity.test.ts` and new fixtures under
   `test/fixtures/render-parity/` covering nested nodes, repeated placeholders, literal `$`
   sequences and the sample tree. Use the same fixtures in a companion frontend PR for
   `src/editor/Main/Preview/renderTemplate.ts`, whose comment says to keep the two renderers in
   sync. That comment still refers to `POST /generate` and a generated file; the frontend PR can
   correct it to `POST /templates/:templateId/generate`. Empty trees differ by design: the backend
   throws and the frontend returns an empty string.
3. **M2.3 — `generate-template` evaluation:** add `docs/plans/generate-template-evaluation.md`
   comparing the local renderer with `@llazyemail/generate-template` 1.9.2. That package offers
   `createGenerator`, `render` and `run`, and its README says a catalog entry's `render` can call
   an existing renderer. Installing it requires a `read:packages` token for GitHub Packages.
   Record whether wrapping `generateHtml` is worthwhile. Preserve the current behavior: generating
   writes no files, and `/generated/:templateId.html` keeps its sandbox Content-Security-Policy.
   Any code integration is a separate later PR and needs Arthur's approval.
4. **M2.4 — Real backend end-to-end test (frontend repository):** the frontend's Playwright tests
   mock the backend (`e2e/backend.ts`). Add an opt-in workflow that starts this API with Postgres 17
   and runs one signed-in flow: register, create a workspace, create a template, generate and log a
   send. Keep the existing mocked tests.

### Milestone 3: CI, auto-rebase and AGENTS.md hardening

1. **M3.1 — CI on real Postgres:** extend the `docker` job in `.github/workflows/ci.yml` to start
   the built image with a Postgres 17 service, check `/health`, and register a user. This is the
   only planned change to `ci.yml`; combine any other CI edits into this PR.
2. **M3.2 — Agent guide:** after #10 merges, append to `AGENTS.md` the auto-rebase convention,
   the frontend contract check, and a rule that PRs must be updated and rechecked when `main`
   changes storage or authentication. Link the new docs from the same update.

### Milestone 4: test coverage gaps

1. **M4.1 — Migration upgrade test:** add `test/migrations.test.ts`. Apply
   `drizzle/0000_init.sql` to PGlite, insert a v3 template and sent email, apply
   `drizzle/0001_auth_workspaces.sql`, and verify that both rows survive with a null
   `workspace_id`. `test/helpers/db.ts` currently starts every test from a fully migrated database.
2. **M4.2 — Server lifecycle test:** add a test for startup and shutdown in `src/server.ts`,
   which runs `main()` on import and is not imported by any current test. Cover migration before
   listening, startup failure, and SIGTERM shutdown with its 10-second timeout. If extracting a
   testable function is needed, keep that refactor in this PR.
3. **M4.3 — Command-line script tests:** add tests for the argument handling and exit behavior of
   `scripts/assign-workspace.ts`, `scripts/import-json.ts` and `scripts/set-password.ts`. The
   underlying functions already have tests in `src/storage/json-import.test.ts` and
   `test/auth.test.ts`; the scripts themselves are separate entry points.
4. **M4.4 — Coverage reporting:** add a `test:coverage` script and the matching Vitest coverage
   provider to `package.json` and `package-lock.json`, and configure it in `vitest.config.ts`.
   Report coverage without enforcing a threshold at first. Add the CI step only after M3.1 merges,
   or fold that step into M3.1 if M4.4 is ready first.

Email delivery and shared rate limiting across API instances are out of scope for this cycle.
`src/common/middleware/rate-limit.ts` counts in memory per instance.

## 4. Open decisions for Arthur

1. Should we update and keep all five existing PRs (#8–#12) in the order above, rather than close
   the outdated ones?
2. Should we add the auto-rebase workflow using
   `LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml`, with merge-based updates by
   default?
3. Should this API keep its own renderer for now and only evaluate `@llazyemail/generate-template`
   in a document?
4. Should sending email remain log-only, with no delivery provider, for this cycle?
5. Should generated HTML links (`/generated/:templateId.html`) remain accessible to anyone with
   the link, without a session?
