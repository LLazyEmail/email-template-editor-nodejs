import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/common/logger.js";
import { loadConfig } from "../src/config/env.js";
import type { DbData } from "../src/storage/db.types.js";
import { JsonFileStore } from "../src/storage/json-file-store.js";

/**
 * End-to-end smoke tests over real HTTP.
 *
 * Unlike test/app.test.ts (Supertest against the Express app), these tests start the app on an
 * ephemeral port (listen(0)) and talk to it with the global fetch, so the Node HTTP server,
 * headers, status codes and static file serving are exercised the way a real client sees them.
 * Each run uses its own temp directory for db.json and the public folder.
 */

interface ApiResponse<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
  text: string;
}

let dir: string;
let dbFile: string;
let publicDir: string;
let server: Server;
let baseUrl: string;

async function startServer(): Promise<void> {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DB_FILE: dbFile,
    PUBLIC_DIR: publicDir,
  });
  const store = new JsonFileStore(dbFile);
  await store.init();
  const app = createApp({ config, store, logger: createLogger(config) });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  baseUrl = "http://127.0.0.1:" + port;
}

async function stopServer(): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
}

async function api<T = unknown>(
  method: string,
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<ApiResponse<T>> {
  const init: RequestInit = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    (init.headers as Record<string, string>)["content-type"] ??= "application/json";
  }
  const res = await fetch(baseUrl + urlPath, init);
  const text = await res.text();
  let parsed: unknown = undefined;
  if (text && res.headers.get("content-type")?.includes("application/json")) {
    parsed = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, body: parsed as T, text };
}

async function readDb(): Promise<DbData> {
  return JSON.parse(await readFile(dbFile, "utf8")) as DbData;
}

type Summary = { id: string; name: string; createdAt: string; updatedAt: string };
type ErrorBody = {
  error: { code: string; message: string; details?: unknown; requestId?: string };
};

const tree = [
  {
    key: "root",
    title: "root",
    value: "<html><body><h1>{{heading}}</h1>{{items}}</body></html>",
    children: [
      { key: "heading", title: "{{heading}}", value: "Weekly menu" },
      {
        key: "items",
        title: "{{items}}",
        value: "<ul>{{item}}</ul>",
        children: [{ key: "item-1", title: "{{item}}", value: "<li>Soup</li>" }],
      },
    ],
  },
];
const expectedHtml = "<html><body><h1>Weekly menu</h1><ul><li>Soup</li></ul></body></html>";

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "api-smoke-"));
  dbFile = path.join(dir, "data", "db.json");
  publicDir = path.join(dir, "public");
  await startServer();
});

afterAll(async () => {
  await stopServer();
  await rm(dir, { recursive: true, force: true });
});

describe("service endpoints", () => {
  it("listens on an ephemeral port and answers GET /health", async () => {
    expect(baseUrl).not.toMatch(/:0$/);
    const res = await api("GET", "/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect(res.headers.get("x-request-id")).toMatch(/^[\w.-]+$/);
  });

  it("creates the storage file on startup", async () => {
    expect(await readDb()).toEqual({ templates: [], sentEmails: [] });
  });

  it("serves the OpenAPI document", async () => {
    const res = await api<{ openapi: string; paths: Record<string, unknown> }>(
      "GET",
      "/openapi.json",
    );
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(Object.keys(res.body.paths)).toContain("/templates/{templateId}/generate");
  });

  it("echoes a valid incoming X-Request-Id and replaces an invalid one", async () => {
    const ok = await api("GET", "/health", undefined, { "x-request-id": "smoke-123" });
    expect(ok.headers.get("x-request-id")).toBe("smoke-123");

    const bad = await api("GET", "/nope", undefined, { "x-request-id": "not valid!" });
    expect(bad.status).toBe(404);
    const id = bad.headers.get("x-request-id");
    expect(id).not.toBe("not valid!");
    expect((bad.body as ErrorBody).error.requestId).toBe(id);
  });
});

describe("template lifecycle over HTTP", () => {
  let templateId: string;
  let sentId: string;
  let generatedUrl: string;

  it("creates an empty template", async () => {
    const res = await api<Summary>("POST", "/templates", { name: "  Smoke newsletter  " });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Smoke newsletter");
    expect(res.body.id).toMatch(/^[\w-]{1,128}$/);
    templateId = res.body.id;

    const list = await api<Summary[]>("GET", "/templates");
    expect(list.body.map((t) => t.id)).toContain(templateId);
    const empty = await api("GET", "/templates/" + templateId + "/tree");
    expect(empty.body).toEqual([]);
  });

  it("refuses to generate or send an empty tree with 422 TREE_EMPTY", async () => {
    const gen = await api<ErrorBody>("POST", "/templates/" + templateId + "/generate");
    expect(gen.status).toBe(422);
    expect(gen.body.error.code).toBe("TREE_EMPTY");

    const send = await api<ErrorBody>("POST", "/templates/" + templateId + "/send", {
      to: ["reader@example.com"],
      subject: "Hi",
    });
    expect(send.status).toBe(422);
    expect(send.body.error.code).toBe("TREE_EMPTY");
  });

  it("saves the tree and adds a nested node", async () => {
    const saved = await api("PUT", "/templates/" + templateId + "/tree", { treeData: tree });
    expect(saved.status).toBe(204);
    expect(saved.text).toBe("");

    const added = await api("POST", "/templates/" + templateId + "/tree/nodes", {
      parentKey: "items",
      item: { key: "item-2", title: "{{item}}", value: "<li>Salad</li>" },
    });
    expect(added.status).toBe(201);

    const got = await api<{ children: { children: { key: string }[] }[] }[]>(
      "GET",
      "/templates/" + templateId + "/tree",
    );
    expect(got.body[0]!.children[1]!.children.map((n) => n.key)).toEqual(["item-1", "item-2"]);
  });

  it("manages the element library", async () => {
    const base = "/templates/" + templateId + "/elements";
    const created = await api("POST", base, { key: "card", title: "{{card}}" });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ key: "card", title: "{{card}}", value: "" });

    const dup = await api<ErrorBody>("POST", base, { key: "card", title: "{{card}}", value: "x" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("CONFLICT");

    const patched = await api("PATCH", base + "/card", { value: "<div>card</div>" });
    expect(patched.status).toBe(204);

    const list = await api("GET", base);
    expect(list.body).toEqual([{ key: "card", title: "{{card}}", value: "<div>card</div>" }]);

    expect((await api("DELETE", base + "/card")).status).toBe(204);
    expect((await api("GET", base)).body).toEqual([]);
  });

  it("generates HTML and serves it as a static file", async () => {
    // Drop the extra item so the rendered output is predictable.
    const removed = await api("DELETE", "/templates/" + templateId + "/tree/nodes/item-2");
    expect(removed.status).toBe(204);

    const gen = await api<{ url: string }>("POST", "/templates/" + templateId + "/generate");
    expect(gen.status).toBe(200);
    generatedUrl = gen.body.url;
    expect(generatedUrl).toBe(baseUrl + "/generated/" + templateId + ".html");

    const file = await fetch(generatedUrl);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toMatch(/text\/html/);
    expect(await file.text()).toBe(expectedHtml);
  });

  it("logs a send with a snapshot of the rendered HTML", async () => {
    const sent = await api<{ id: string; status: string; templateName: string; html?: string }>(
      "POST",
      "/templates/" + templateId + "/send",
      { to: ["a@example.com", "b@example.com"], subject: "Menu of the week" },
    );
    expect(sent.status).toBe(201);
    expect(sent.body.status).toBe("logged");
    expect(sent.body.templateName).toBe("Smoke newsletter");
    expect(sent.body.html).toBeUndefined();
    sentId = sent.body.id;

    const entry = await api<{ html: string; to: string[] }>("GET", "/sent-emails/" + sentId);
    expect(entry.status).toBe(200);
    expect(entry.body.html).toBe(expectedHtml);
    expect(entry.body.to).toEqual(["a@example.com", "b@example.com"]);
  });

  it("renames the template and keeps the sent-email log after deletion", async () => {
    const renamed = await api("PATCH", "/templates/" + templateId, { name: "Renamed newsletter" });
    expect(renamed.status).toBe(204);
    const got = await api<Summary>("GET", "/templates/" + templateId);
    expect(got.body.name).toBe("Renamed newsletter");

    expect((await api("DELETE", "/templates/" + templateId)).status).toBe(204);
    expect((await api<ErrorBody>("GET", "/templates/" + templateId)).status).toBe(404);
    expect((await fetch(generatedUrl)).status).toBe(404);

    const log = await api<{ id: string; templateName: string }[]>("GET", "/sent-emails");
    expect(log.body.find((e) => e.id === sentId)?.templateName).toBe("Smoke newsletter");
  });

  it("persists data across a server restart", async () => {
    const created = await api<Summary>("POST", "/templates", { name: "Survives restart" });
    await stopServer();
    await startServer();

    const list = await api<Summary[]>("GET", "/templates");
    expect(list.body.map((t) => t.id)).toContain(created.body.id);
    const log = await api<{ id: string }[]>("GET", "/sent-emails");
    expect(log.body.map((e) => e.id)).toContain(sentId);
  });
});

describe("concurrency and errors over HTTP", () => {
  it("serializes concurrent writes without losing any", async () => {
    const names = Array.from({ length: 12 }, (_, i) => "Concurrent " + i);
    const results = await Promise.all(
      names.map((name) => api<Summary>("POST", "/templates", { name })),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);

    const stored = (await readDb()).templates.map((t) => t.name);
    for (const name of names) expect(stored).toContain(name);
  });

  it("returns VALIDATION_ERROR with every issue", async () => {
    const res = await api<ErrorBody>("POST", "/templates", { name: "   " });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ location: "body", path: "name" }),
    ]);
  });

  it("returns INVALID_JSON for a malformed body", async () => {
    const res = await api<ErrorBody>("POST", "/templates", "{not json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("returns 404 NOT_FOUND for unknown templates and routes", async () => {
    const missing = await api<ErrorBody>("GET", "/templates/does-not-exist/tree");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");

    const route = await api<ErrorBody>("GET", "/definitely/not/a/route");
    expect(route.status).toBe(404);
    expect(route.body.error.message).toContain("GET /definitely/not/a/route");
  });

  it("rejects a template id with unsafe characters with 400", async () => {
    const res = await api<ErrorBody>("GET", "/templates/" + encodeURIComponent("a b!"));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("migrates a legacy v2 db.json on load", async () => {
    const legacyFile = path.join(dir, "legacy.json");
    await writeFile(
      legacyFile,
      JSON.stringify({
        recipeTemplate: { tree: [], options: [{ key: "o", title: "t", value: "v" }] },
      }),
    );
    const migrated = await new JsonFileStore(legacyFile).read();
    expect(migrated.templates).toHaveLength(1);
    expect(migrated.templates[0]!.name).toBe("Default template");
    expect(migrated.templates[0]!.elements).toEqual([{ key: "o", title: "t", value: "v" }]);
  });
});
