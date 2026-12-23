import { readFile } from "node:fs/promises";
import path from "node:path";
import { Router, type Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/common/logger.js";
import { loadConfig } from "../src/config/env.js";
import { buildOpenApiDocument } from "../src/openapi.js";
import { createPgRepositories } from "../src/storage/pg-repositories.js";
import { createTestDb, type TestDb } from "./helpers/db.js";

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

let testDb: TestDb;
let app: Express;
let buildApp: () => Express;

beforeAll(async () => {
  testDb = await createTestDb();
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgres://unused",
    PUBLIC_DIR: path.join(import.meta.dirname, "..", "public"),
  });
  buildApp = () =>
    createApp({
      config,
      ...createPgRepositories(testDb.db),
      logger: createLogger(config),
    });
  app = buildApp();
});

interface RouteLayer {
  route?: { path: string; methods: Record<string, boolean> };
  handle: unknown;
}
interface RouterLike {
  stack: RouteLayer[];
}
const isRouter = (handle: unknown): handle is RouterLike =>
  typeof handle === "function" && Array.isArray((handle as Partial<RouterLike>).stack);

/**
 * Lists every route as "METHOD /path" in OpenAPI form (`:key` → `{key}`).
 * Express 5 does not keep a router's mount path, so `use` records which router was mounted where.
 * Reads `router.stack` and `layer.route` (Express internals, unchanged since Express 4): if an
 * Express upgrade changes them, the sanity check in the test below fails instead of passing empty.
 */
function listRoutes(root: RouterLike, use: MockInstance): string[] {
  const mountPath = (parent: RouterLike, child: RouterLike): string => {
    const i = use.mock.calls.findIndex(
      (args, n) => use.mock.contexts[n] === parent && args.includes(child),
    );
    const path: unknown = use.mock.calls[i]?.[0];
    return typeof path === "string" ? path : "/";
  };
  const join = (...parts: string[]) =>
    `/${parts.join("/")}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");

  const walk = (router: RouterLike, prefix: string): string[] =>
    router.stack.flatMap((layer) => {
      if (layer.route) {
        const path = join(prefix, layer.route.path).replace(/:(\w+)/g, "{$1}");
        return Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${path}`);
      }
      return isRouter(layer.handle)
        ? walk(layer.handle, join(prefix, mountPath(router, layer.handle)))
        : [];
    });

  return walk(root, "/");
}

afterAll(async () => {
  await testDb.close();
});

/** Every documented operation as [method, path, operation]. */
function operations(): [string, string, { security?: unknown[] }][] {
  return Object.entries(buildOpenApiDocument().paths).flatMap(([route, item]) =>
    METHODS.filter((m) => m in item).map((m): [string, string, { security?: unknown[] }] => [
      m.toUpperCase(),
      route,
      (item as Record<string, { security?: unknown[] }>)[m]!,
    ]),
  );
}

describe("OpenAPI contract", () => {
  it("committed openapi.json is up to date (run `npm run openapi` after changing routes)", async () => {
    const committed = JSON.parse(
      await readFile(path.join(import.meta.dirname, "..", "openapi.json"), "utf8"),
    ) as unknown;

    expect(committed).toEqual(buildOpenApiDocument());
  });

  it("is served at GET /openapi.json", async () => {
    const res = await request(app).get("/openapi.json").expect(200);

    expect(res.body).toEqual(buildOpenApiDocument());
  });

  it("documents every route the app has, and only those (see buildOpenApiDocument())", () => {
    const use = vi.spyOn(Router.prototype as { use: (...args: unknown[]) => unknown }, "use");
    const routes = listRoutes((buildApp() as unknown as { router: RouterLike }).router, use);

    // Sanity check: an empty or wrong list means Express internals changed, not that all is well.
    expect(routes).toContain("PATCH /templates/{templateId}/tree/nodes/{key}");
    expect([...routes].sort()).toEqual(
      operations()
        .map(([method, url]) => `${method} ${url}`)
        .sort(),
    );
  });

  it("marks exactly the routes that work without a session as public", async () => {
    for (const [method, route, operation] of operations()) {
      // Ids that pass validation; with a session most of these would be a 404.
      const url = route.replace(/\{\w+\}/g, "00000000-0000-4000-8000-000000000001");
      const verb = method.toLowerCase() as (typeof METHODS)[number];
      const res = await request(app)[verb](url).send({});

      const { code } = (res.body as { error?: { code?: string } }).error ?? {};
      expect(code === "UNAUTHORIZED", `${method} ${route}`).toBe(operation.security === undefined);
    }
  });
});
