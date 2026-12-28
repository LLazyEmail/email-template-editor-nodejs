# Contributing

Thanks for your interest in contributing to **email-template-editor-nodejs**, the REST API for the [LLazyEmail email template editor](https://github.com/LLazyEmail/email-template-editor-reactjs).

This guide covers the setup, the checks to run and the pull request workflow. For the architecture, the API contract and the coding rules in detail, see [`AGENTS.md`](AGENTS.md). The [`README.md`](README.md) documents configuration, every endpoint and Docker.

## Prerequisites

- Node.js 24 (Active LTS). The version is pinned in [`.nvmrc`](.nvmrc) and `package.json` requires `node >= 24`; with nvm run `nvm use`.
- npm (the lock file is `package-lock.json`).
- Docker, only if you want to build or run the container image.

## Setup

```bash
git clone https://github.com/LLazyEmail/email-template-editor-nodejs.git
cd email-template-editor-nodejs
npm ci
cp .env.example .env   # optional, the defaults work out of the box
npm run dev            # http://localhost:9000, hot reload, pretty logs
```

Configuration options (`PORT`, `DB_FILE`, `PUBLIC_DIR`, `CORS_ORIGIN`, `BODY_LIMIT`, `LOG_LEVEL`, `NODE_ENV`) are described in the README. Do not commit `.env`.

## Development commands

| Command                | What it does                                                   |
| ---------------------- | -------------------------------------------------------------- |
| `npm run dev`          | Run from sources with hot reload (`tsx watch`)                 |
| `npm run build`        | Compile to `dist/`                                             |
| `npm start`            | Run the compiled server (`node dist/server.js`)                |
| `npm test`             | Unit and HTTP integration tests (Vitest + Supertest)           |
| `npm run test:watch`   | Run the tests in watch mode                                    |
| `npm run typecheck`    | Type-check with `tsc --noEmit`                                 |
| `npm run lint`         | ESLint                                                         |
| `npm run format`       | Format with Prettier                                           |
| `npm run format:check` | Check formatting (runs in CI)                                  |
| `npm run openapi`      | Regenerate [`openapi.json`](openapi.json) from the zod schemas |

## Checks before opening a pull request

CI runs the same steps, so run them locally first:

```bash
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

If you changed a route or a schema, also run `npm run openapi` and commit the updated `openapi.json`. `test/openapi.test.ts` fails when the committed file is stale, documents a route the app does not have, or misses a route the app has. Keep the endpoint table in `README.md` in sync with `openapi.json`.

The CI workflow also builds the Docker image (`docker build -t email-template-editor-nodejs .`).

## Branch and pull request workflow

1. Open an issue first for bugs or larger features, so the approach can be discussed.
2. Branch from `main` with a descriptive name (existing branches use prefixes such as `feat/`, `fix/`, `test/`, `chore/` or `docs/`).
3. Keep one concern per pull request.
4. Make the change and add or update tests.
5. Run the checks listed above.
6. Open a pull request against `main` and fill in [`.github/pull_request_template.md`](.github/pull_request_template.md) (What, Why, How to verify, Checklist). Link the issue it closes.
7. A breaking API change needs a matching pull request in [email-template-editor-reactjs](https://github.com/LLazyEmail/email-template-editor-reactjs); link it from the pull request.
8. Reviewers are requested automatically through [`.github/CODEOWNERS`](.github/CODEOWNERS). Wait for CI to pass and for review before merging.

## Code conventions

- **TypeScript, strict mode, ESM.** Use `.js` extensions in relative imports (`NodeNext`) and `import type` for type-only imports.
- **Layered modules.** Each module in `src/modules/<module>/` has a router (routes and zod validation), a controller (HTTP only) and a service (business rules). Dependencies are wired in `src/routes.ts`.
- **Validation.** Validate every request body and path parameter with a zod schema in `<module>.schemas.ts` through `validate()`.
- **Errors.** Services throw `AppError` subclasses and never write responses. All errors keep the single JSON shape `{ error: { code, message, details?, requestId } }`.
- **Persistence.** Access data only through the `TemplateStore` interface; do not read or write `db.json` elsewhere.
- **Logging.** Do not use `console.*` (ESLint `no-console`); use the request logger `req.log` or the injected `logger`.
- **Formatting and linting.** Prettier settings are in [`.prettierrc.json`](.prettierrc.json) and ESLint rules in [`eslint.config.js`](eslint.config.js).
- **Tests.** HTTP behavior is tested in `test/*.test.ts` with Supertest against `createApp()` and a temporary `db.json`; pure logic is tested next to the code (`*.test.ts`). Tests must never touch the real `db.json`.
- **Dependencies.** Renovate keeps dependencies up to date (`renovate.json`). Do not upgrade to TypeScript 7 yet, because typescript-eslint does not support it.

## License

By contributing, you agree that your contributions are licensed under the [ISC License](LICENSE) of this repository.
