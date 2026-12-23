import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/common/logger.js";
import { loadConfig } from "../src/config/env.js";
import type { Template, TreeNode } from "../src/storage/db.types.js";
import { createPgRepositories } from "../src/storage/pg-repositories.js";
import type { Repositories, TemplateRepository } from "../src/storage/repositories.js";
import { createTestDb, type TestDb } from "./helpers/db.js";
import { WORKSPACE_ID, as, seedWorkspace } from "./helpers/users.js";

const fixturesDir = path.join(import.meta.dirname, "fixtures");
const SEED_TIME = "2026-01-01T00:00:00.000Z";
const T1 = "/templates/t1";
const TEMPLATES = `/workspaces/${WORKSPACE_ID}/templates`;
const SENT_EMAILS = `/workspaces/${WORKSPACE_ID}/sent-emails`;

let testDb: TestDb;
let repos: Repositories;
let templates: TemplateRepository;
let sentEmails: Repositories["sentEmails"];
let app: Express;

function buildApp(templateRepo?: TemplateRepository, env: Record<string, string> = {}): Express {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    // Not connected: the tests pass repositories over PGlite.
    DATABASE_URL: "postgres://unused",
    PUBLIC_DIR: path.join(import.meta.dirname, "..", "public"),
    ...env,
  });
  return createApp({
    config,
    ...repos,
    templates: templateRepo ?? templates,
    logger: createLogger(config),
  });
}

type Summary = {
  id: string;
  workspaceId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

async function createTemplate(name: string): Promise<Summary> {
  const res = await as(app).post(TEMPLATES).send({ name }).expect(201);
  return res.body as Summary;
}

/** Puts t1's updatedAt back to the seed value, to see whether the next call bumps it. */
async function resetUpdatedAt(): Promise<void> {
  await templates.update("t1", (template) => {
    template.updatedAt = SEED_TIME;
  });
}

function readTemplate(id = "t1"): Promise<Template> {
  return templates.get(id);
}

/** Everything in the database, to check that a failed request changed nothing. */
async function snapshot() {
  return {
    templates: await templates.list(WORKSPACE_ID),
    sentEmails: await sentEmails.list(WORKSPACE_ID),
  };
}

const readExpectedHtml = () =>
  readFile(path.join(fixturesDir, "treeDataExample.expected.html"), "utf8");

beforeAll(async () => {
  testDb = await createTestDb();
  repos = createPgRepositories(testDb.db);
  ({ templates, sentEmails } = repos);
});

beforeEach(async () => {
  await testDb.reset();
  await seedWorkspace(repos);
  const tree = JSON.parse(await readFile(path.join(fixturesDir, "treeDataExample.json"), "utf8"));
  await templates.create({
    id: "t1",
    workspaceId: WORKSPACE_ID,
    name: "Weekly menu",
    tree,
    elements: [{ key: "el-1", title: "{{block}}", value: "<div>block</div>" }],
    createdAt: SEED_TIME,
    updatedAt: SEED_TIME,
  });
  app = buildApp();
});

afterAll(async () => {
  await testDb.close();
});

describe("GET /health", () => {
  it("returns ok", async () => {
    await as(app).get("/health").expect(200, { status: "ok" });
  });
});

describe("tree (/templates/:templateId/tree)", () => {
  it("GET /tree returns the stored tree", async () => {
    const res = await as(app).get(`${T1}/tree`).expect(200);
    expect(res.body[0].key).toBe("0-0");
  });

  it("PUT /tree replaces the tree", async () => {
    const treeData = [{ key: "1", title: "root", value: "<p></p>", children: [] }];
    await as(app).put(`${T1}/tree`).send({ treeData }).expect(204);
    expect((await readTemplate()).tree).toEqual(treeData);
  });

  it("PUT /tree rejects a missing treeData with 400", async () => {
    const res = await as(app).put(`${T1}/tree`).send({}).expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details[0]).toMatchObject({ location: "body", path: "treeData" });
  });

  it("PUT /tree rejects duplicate keys with 409", async () => {
    const node = { key: "dup", title: "t", value: "v" };
    await as(app)
      .put(`${T1}/tree`)
      .send({ treeData: [node, node] })
      .expect(409);
  });

  it("POST /tree/nodes adds a child node", async () => {
    const item = { key: "new", title: "{{new}}", value: "N", children: [] };
    const res = await as(app)
      .post(`${T1}/tree/nodes`)
      .send({ parentKey: "0-0-0", item })
      .expect(201);
    expect(res.body).toEqual(item);
    const parent = (await readTemplate()).tree[0]!.children![0]!;
    expect(parent.children!.at(-1)).toEqual(item);
  });

  it("POST /tree/nodes stores a missing child value as an empty string", async () => {
    const item = { key: "new", title: "{{new}}", children: [{ key: "child", title: "{{c}}" }] };
    const res = await as(app).post(`${T1}/tree/nodes`).send({ parentKey: "0-0", item }).expect(201);
    expect(res.body).toEqual({
      key: "new",
      title: "{{new}}",
      value: "",
      children: [{ key: "child", title: "{{c}}", value: "" }],
    });
  });

  it("POST /tree/nodes returns 404 for an unknown parent", async () => {
    const item = { key: "new", title: "t", value: "v" };
    const res = await as(app)
      .post(`${T1}/tree/nodes`)
      .send({ parentKey: "nope", item })
      .expect(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("POST /tree/nodes returns 409 when the key already exists", async () => {
    const item = { key: "0-0-0-0", title: "t", value: "v" };
    await as(app).post(`${T1}/tree/nodes`).send({ parentKey: "0-0", item }).expect(409);
  });

  it("PATCH /tree/nodes/:key updates title and value", async () => {
    await as(app)
      .patch(`${T1}/tree/nodes/0-0-0-0`)
      .send({ title: "{{oneBlock}}", value: "<b>changed</b>" })
      .expect(204);
    const node = (await readTemplate()).tree[0]!.children![0]!.children![0]!;
    expect(node).toMatchObject({ title: "{{oneBlock}}", value: "<b>changed</b>" });
  });

  it("PATCH /tree/nodes/:key handles URL-encoded keys", async () => {
    const key = "2023-03-12T13:59:38.929Z3";
    const item: TreeNode = { key, title: "t", value: "v" };
    await as(app).post(`${T1}/tree/nodes`).send({ parentKey: "0-0", item }).expect(201);
    await as(app)
      .patch(`${T1}/tree/nodes/${encodeURIComponent(key)}`)
      .send({ value: "v2" })
      .expect(204);
  });

  it("PATCH /tree/nodes/:key requires at least one field", async () => {
    await as(app).patch(`${T1}/tree/nodes/0-0-0-0`).send({}).expect(400);
  });

  it("PATCH /tree/nodes/:key returns 404 for an unknown node", async () => {
    await as(app).patch(`${T1}/tree/nodes/nope`).send({ value: "x" }).expect(404);
  });

  it("DELETE /tree/nodes/:key removes a node", async () => {
    await as(app).delete(`${T1}/tree/nodes/0-0-0-2`).expect(204);
    const items = (await readTemplate()).tree[0]!.children![0]!;
    expect(items.children!.map((n) => n.key)).toEqual(["0-0-0-0", "0-0-0-1"]);
  });

  it("DELETE /tree/nodes/:key returns 404 for an unknown node", async () => {
    await as(app).delete(`${T1}/tree/nodes/nope`).expect(404);
  });
});

describe("elements (/templates/:templateId/elements)", () => {
  it("GET /elements lists elements", async () => {
    const res = await as(app).get(`${T1}/elements`).expect(200);
    expect(res.body).toEqual([{ key: "el-1", title: "{{block}}", value: "<div>block</div>" }]);
  });

  it("POST /elements creates an element and strips unknown fields", async () => {
    const element = { key: "el-2", title: "{{x}}", value: "<i>x</i>" };
    const res = await as(app)
      .post(`${T1}/elements`)
      .send({ ...element, extra: 1 })
      .expect(201);
    expect(res.body).toEqual(element);
    expect((await readTemplate()).elements.at(-1)).toEqual(element);
  });

  it("POST /elements returns 409 for a duplicate key", async () => {
    await as(app).post(`${T1}/elements`).send({ key: "el-1", title: "t", value: "v" }).expect(409);
  });

  it("POST /elements returns 400 for an invalid body", async () => {
    const res = await as(app).post(`${T1}/elements`).send({ key: "" }).expect(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(["key", "title"]);
  });

  it("PATCH /elements/:key updates an element", async () => {
    await as(app).patch(`${T1}/elements/el-1`).send({ value: "<p>new</p>" }).expect(204);
    expect((await readTemplate()).elements[0]).toEqual({
      key: "el-1",
      title: "{{block}}",
      value: "<p>new</p>",
    });
  });

  it("PATCH /elements/:key returns 404 for an unknown element", async () => {
    await as(app).patch(`${T1}/elements/nope`).send({ value: "x" }).expect(404);
  });

  it("DELETE /elements/:key removes an element", async () => {
    await as(app).delete(`${T1}/elements/el-1`).expect(204);
    expect((await readTemplate()).elements).toEqual([]);
  });

  it("DELETE /elements/:key returns 404 for an unknown element", async () => {
    await as(app).delete(`${T1}/elements/nope`).expect(404);
  });
});

describe("POST /templates/:templateId/generate", () => {
  it("returns the URL /generated/<templateId>.html, which serves the rendered template", async () => {
    const res = await as(app).post(`${T1}/generate`).expect(200);
    const url = new URL(res.body.url);
    expect(url.pathname).toBe("/generated/t1.html");

    const page = await as(app).get(url.pathname).expect(200);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.text).toBe(await readExpectedHtml());
  });

  it("serves each template at its own URL", async () => {
    const other = await createTemplate("Other");
    const treeData = [{ key: "1", title: "root", value: "<p>other</p>" }];
    await as(app).put(`/templates/${other.id}/tree`).send({ treeData }).expect(204);

    const first = await as(app).post(`${T1}/generate`).expect(200);
    const second = await as(app).post(`/templates/${other.id}/generate`).expect(200);

    expect(new URL(second.body.url).pathname).toBe(`/generated/${other.id}.html`);
    expect(second.body.url).not.toBe(first.body.url);
    await as(app).get(new URL(second.body.url).pathname).expect(200, "<p>other</p>");
  });

  it("returns 422 when the tree is empty", async () => {
    await as(app).put(`${T1}/tree`).send({ treeData: [] }).expect(204);
    const res = await as(app).post(`${T1}/generate`).expect(422);
    expect(res.body.error.code).toBe("TREE_EMPTY");
  });
});

describe("GET /generated/:templateId.html", () => {
  it("renders the template's current tree, not a snapshot from generate", async () => {
    await as(app).post(`${T1}/generate`).expect(200);
    const treeData = [{ key: "1", title: "root", value: "<p>changed</p>" }];
    await as(app).put(`${T1}/tree`).send({ treeData }).expect(204);

    await as(app).get("/generated/t1.html").expect(200, "<p>changed</p>");
  });

  it("returns 422 when the tree is empty", async () => {
    await as(app).put(`${T1}/tree`).send({ treeData: [] }).expect(204);
    const res = await as(app).get("/generated/t1.html").expect(422);
    expect(res.body.error.code).toBe("TREE_EMPTY");
  });

  it("rejects a malformed template id with 400", async () => {
    const res = await as(app).get("/generated/bad%20id.html").expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "params", path: "templateId" });
  });

  it("still serves the static examples from the public directory", async () => {
    const res = await as(app).get("/nmtgTemplate.html").expect(200);
    expect(res.headers["content-type"]).toContain("text/html");
  });
});

describe("templates", () => {
  it("GET /workspaces/:workspaceId/templates lists summaries without tree or elements", async () => {
    const res = await as(app).get(TEMPLATES).expect(200);
    expect(res.body).toEqual([
      {
        id: "t1",
        workspaceId: WORKSPACE_ID,
        name: "Weekly menu",
        createdAt: SEED_TIME,
        updatedAt: SEED_TIME,
      },
    ]);
  });

  it("GET /workspaces/:workspaceId/templates lists the most recently changed template first", async () => {
    const t1 = await readTemplate();
    const at = (day: string) => `2026-01-${day}T00:00:00.000Z`;
    await templates.create({ ...t1, id: "t2", createdAt: at("02"), updatedAt: at("05") });
    await templates.create({ ...t1, id: "t3", createdAt: at("03"), updatedAt: at("03") });
    const ids = async () =>
      ((await as(app).get(TEMPLATES).expect(200)).body as Summary[]).map((t) => t.id);

    expect(await ids()).toEqual(["t2", "t3", "t1"]);

    await as(app).patch("/templates/t1").send({ name: "Renamed" }).expect(204);
    expect(await ids()).toEqual(["t1", "t2", "t3"]);
  });

  it("POST /workspaces/:workspaceId/templates creates an empty template", async () => {
    const res = await as(app).post(TEMPLATES).send({ name: "  Newsletter  " }).expect(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[\w-]{36}$/),
      workspaceId: WORKSPACE_ID,
      name: "Newsletter",
      createdAt: expect.any(String),
      updatedAt: res.body.createdAt,
    });
    expect(await readTemplate(res.body.id)).toMatchObject({ tree: [], elements: [] });
    await as(app).get(`/templates/${res.body.id}/tree`).expect(200, []);
    await as(app).get(`/templates/${res.body.id}/elements`).expect(200, []);
  });

  it("POST /workspaces/:workspaceId/templates validates the name", async () => {
    for (const name of [undefined, "", "   ", "x".repeat(201)]) {
      const res = await as(app).post(TEMPLATES).send({ name }).expect(400);
      expect(res.body.error.details[0]).toMatchObject({ location: "body", path: "name" });
    }
  });

  it("GET /templates/:templateId returns the summary", async () => {
    await as(app).get("/templates/t1").expect(200, {
      id: "t1",
      workspaceId: WORKSPACE_ID,
      name: "Weekly menu",
      createdAt: SEED_TIME,
      updatedAt: SEED_TIME,
    });
  });

  it("PATCH /templates/:templateId renames and bumps updatedAt", async () => {
    await as(app).patch("/templates/t1").send({ name: "Menu #2" }).expect(204);
    const template = await readTemplate();
    expect(template.name).toBe("Menu #2");
    expect(template.updatedAt > SEED_TIME).toBe(true);
    expect(template.createdAt).toBe(SEED_TIME);
  });

  it("PATCH /templates/:templateId rejects an empty name", async () => {
    await as(app).patch("/templates/t1").send({ name: "" }).expect(400);
  });

  it("DELETE /templates/:templateId removes the template and its generated page", async () => {
    await as(app).post(`${T1}/generate`).expect(200);
    await as(app).get("/generated/t1.html").expect(200);

    await as(app).delete("/templates/t1").expect(204);

    expect(await templates.list(WORKSPACE_ID)).toEqual([]);
    await as(app).get("/generated/t1.html").expect(404);
    await as(app).get("/templates/t1").expect(404);
  });

  it("DELETE /templates/:templateId works when nothing was generated", async () => {
    await as(app).delete("/templates/t1").expect(204);
  });

  it("rejects a malformed template id with 400", async () => {
    const res = await as(app)
      .get(`/templates/${encodeURIComponent("../t1")}`)
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "params", path: "templateId" });
  });

  it.each([
    ["get", "/templates/nope"],
    ["patch", "/templates/nope", { name: "x" }],
    ["delete", "/templates/nope"],
    ["get", "/templates/nope/tree"],
    ["put", "/templates/nope/tree", { treeData: [] }],
    ["post", "/templates/nope/tree/nodes", { parentKey: "0-0", item: { key: "k", title: "t" } }],
    ["patch", "/templates/nope/tree/nodes/0-0", { value: "x" }],
    ["delete", "/templates/nope/tree/nodes/0-0"],
    ["get", "/templates/nope/elements"],
    ["post", "/templates/nope/elements", { key: "k", title: "t" }],
    ["patch", "/templates/nope/elements/el-1", { value: "x" }],
    ["delete", "/templates/nope/elements/el-1"],
    ["post", "/templates/nope/generate"],
    ["post", "/templates/nope/send", { to: ["a@example.com"], subject: "Hi" }],
    ["get", "/generated/nope.html"],
  ] as const)("%s %s returns 404 for an unknown template", async (method, url, body?: object) => {
    const before = await snapshot();
    const res = await as(app)[method](url).send(body).expect(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
      message: 'Template "nope" not found',
    });
    expect(await snapshot()).toEqual(before);
  });

  it("bumps updatedAt on every tree and element change", async () => {
    const changes: [string, string, object?][] = [
      ["put", "/tree", { treeData: [{ key: "1", title: "root", value: "" }] }],
      ["post", "/tree/nodes", { parentKey: "1", item: { key: "2", title: "t" } }],
      ["patch", "/tree/nodes/2", { value: "x" }],
      ["delete", "/tree/nodes/2"],
      ["post", "/elements", { key: "el-2", title: "t" }],
      ["patch", "/elements/el-2", { value: "x" }],
      ["delete", "/elements/el-2"],
    ];
    for (const [method, url, body] of changes) {
      await resetUpdatedAt();
      const call = as(app)[method as "post"](`${T1}${url}`);
      expect((await call.send(body)).status, `${method} ${url}`).toBeLessThan(300);
      expect((await readTemplate()).updatedAt > SEED_TIME, `${method} ${url}`).toBe(true);
    }
  });

  it("keeps node and element keys separate between templates", async () => {
    const other = await createTemplate("Other");
    const root = { key: "1", title: "root", value: "<p>{{a}}</p>" };

    // Same keys in two templates do not clash.
    await as(app)
      .put(`${T1}/tree`)
      .send({ treeData: [root] })
      .expect(204);
    await as(app)
      .put(`/templates/${other.id}/tree`)
      .send({ treeData: [root] })
      .expect(204);
    const child = { key: "a", title: "{{a}}", value: "A" };
    await as(app).post(`${T1}/tree/nodes`).send({ parentKey: "1", item: child }).expect(201);
    await as(app)
      .post(`/templates/${other.id}/tree/nodes`)
      .send({ parentKey: "1", item: child })
      .expect(201);
    await as(app)
      .post(`/templates/${other.id}/elements`)
      .send({ key: "el-1", title: "{{other}}" })
      .expect(201);

    // Changes to one template do not touch the other.
    await as(app).delete(`/templates/${other.id}/tree/nodes/a`).expect(204);
    await as(app).patch(`${T1}/elements/el-1`).send({ value: "changed" }).expect(204);

    expect((await readTemplate()).tree[0]!.children).toEqual([child]);
    expect((await readTemplate(other.id)).tree[0]!.children).toEqual([]);
    await as(app)
      .get(`/templates/${other.id}/elements`)
      .expect(200, [{ key: "el-1", title: "{{other}}", value: "" }]);
    expect((await readTemplate()).elements).toEqual([
      { key: "el-1", title: "{{block}}", value: "changed" },
    ]);
  });
});

describe("sent emails", () => {
  const send = (templateId: string, body: object) =>
    as(app).post(`/templates/${templateId}/send`).send(body);

  it("POST /templates/:templateId/send logs the rendered template", async () => {
    const res = await send("t1", {
      to: ["a@example.com", "b@example.org"],
      subject: "  Weekly menu  ",
    }).expect(201);

    expect(res.body).toEqual({
      id: expect.stringMatching(/^[\w-]{36}$/),
      templateId: "t1",
      templateName: "Weekly menu",
      to: ["a@example.com", "b@example.org"],
      subject: "Weekly menu",
      status: "logged",
      createdAt: expect.any(String),
    });

    expect(await sentEmails.list(WORKSPACE_ID)).toEqual([res.body]);
    expect(await sentEmails.get(res.body.id)).toEqual({
      ...res.body,
      html: await readExpectedHtml(),
    });
    // Sending does not change the template.
    expect((await readTemplate()).updatedAt).toBe(SEED_TIME);
  });

  it("POST /templates/:templateId/send returns 422 for an empty tree", async () => {
    await as(app).put(`${T1}/tree`).send({ treeData: [] }).expect(204);
    const res = await send("t1", { to: ["a@example.com"], subject: "Hi" }).expect(422);
    expect(res.body.error.code).toBe("TREE_EMPTY");
    expect(await sentEmails.list(WORKSPACE_ID)).toEqual([]);
  });

  it.each([
    [{ subject: "Hi" }, "to"],
    [{ to: [], subject: "Hi" }, "to"],
    [{ to: ["not-an-email"], subject: "Hi" }, "to.0"],
    [{ to: ["a@example.com", "x@"], subject: "Hi" }, "to.1"],
    [{ to: Array.from({ length: 51 }, (_, i) => `u${i}@example.com`), subject: "Hi" }, "to"],
    [{ to: ["a@example.com"] }, "subject"],
    [{ to: ["a@example.com"], subject: "   " }, "subject"],
    [{ to: ["a@example.com"], subject: "x".repeat(301) }, "subject"],
  ])("POST /templates/:templateId/send rejects %j with 400", async (body, field) => {
    const res = await send("t1", body).expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
    expect(await sentEmails.list(WORKSPACE_ID)).toEqual([]);
  });

  it("GET /workspaces/:workspaceId/sent-emails lists summaries without html, newest first", async () => {
    await as(app).get(SENT_EMAILS).expect(200, []);

    const first = await send("t1", { to: ["a@example.com"], subject: "First" }).expect(201);
    const second = await send("t1", { to: ["b@example.com"], subject: "Second" }).expect(201);

    const res = await as(app).get(SENT_EMAILS).expect(200);
    expect(res.body).toEqual([second.body, first.body]);
    expect(res.body[0]).not.toHaveProperty("html");
  });

  it("GET /sent-emails/:id returns the entry with its html", async () => {
    const sent = await send("t1", { to: ["a@example.com"], subject: "Hi" }).expect(201);
    const res = await as(app).get(`/sent-emails/${sent.body.id}`).expect(200);
    expect(res.body).toEqual({ ...sent.body, html: expect.stringContaining("<") });
  });

  it("GET /sent-emails/:id returns 404 for an unknown id", async () => {
    const res = await as(app).get("/sent-emails/nope").expect(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("keeps log entries after their template is deleted or renamed", async () => {
    const sent = await send("t1", { to: ["a@example.com"], subject: "Hi" }).expect(201);
    await as(app).delete("/templates/t1").expect(204);

    const res = await as(app).get(`/sent-emails/${sent.body.id}`).expect(200);
    expect(res.body).toMatchObject({ templateId: "t1", templateName: "Weekly menu" });
    expect((await as(app).get(SENT_EMAILS)).body).toHaveLength(1);
  });
});

describe("cross-cutting behaviour", () => {
  it("returns a JSON 404 for unknown routes", async () => {
    const res = await as(app).get("/nope").expect(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
      message: "Route GET /nope not found",
    });
  });

  it("generates a request id and includes it in errors", async () => {
    const res = await as(app).get("/nope");
    const id = res.headers["x-request-id"];
    expect(id).toMatch(/^[\w-]{36}$/);
    expect(res.body.error.requestId).toBe(id);
  });

  it("reuses a valid incoming request id", async () => {
    const res = await as(app).get("/health").set("X-Request-Id", "abc-123");
    expect(res.headers["x-request-id"]).toBe("abc-123");
  });

  it("returns 400 INVALID_JSON for a malformed body", async () => {
    const res = await as(app)
      .post(`${T1}/elements`)
      .set("Content-Type", "application/json")
      .send("{bad")
      .expect(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("returns 413 when the body exceeds the limit", async () => {
    const small = buildApp(undefined, { BODY_LIMIT: "1kb" });
    const res = await as(small)
      .post(`${T1}/elements`)
      .send({ key: "k", title: "t", value: "x".repeat(2048) })
      .expect(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("returns 500 without leaking internals for unexpected errors", async () => {
    const fail = () => Promise.reject(new Error("disk on fire"));
    const broken: TemplateRepository = {
      list: fail,
      get: fail,
      create: fail,
      update: fail,
      delete: fail,
    };
    const res = await as(buildApp(broken, { NODE_ENV: "production" }))
      .get(`${T1}/tree`)
      .expect(500);
    expect(res.body.error).toMatchObject({
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    expect(JSON.stringify(res.body)).not.toContain("disk on fire");
  });

  it("allows CORS and exposes the request id header", async () => {
    const res = await as(app).get("/health").set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(res.headers["access-control-expose-headers"]).toContain("X-Request-Id");
  });

  it("restricts CORS to configured origins", async () => {
    const restricted = buildApp(undefined, { CORS_ORIGIN: "http://allowed.test" });
    const res = await as(restricted).get("/health").set("Origin", "http://evil.test");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
