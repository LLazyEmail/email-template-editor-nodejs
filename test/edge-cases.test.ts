import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/common/logger.js";
import { loadConfig } from "../src/config/env.js";
import type { DbData, Template } from "../src/storage/db.types.js";
import { JsonFileStore } from "../src/storage/json-file-store.js";
import type { TemplateStore } from "../src/storage/template-store.js";

const SEED_TIME = "2026-01-01T00:00:00.000Z";
const T1 = "/templates/t1";

let dir: string;
let dbFile: string;
let app: Express;

function buildApp(store?: TemplateStore, env: Record<string, string> = {}): Express {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DB_FILE: dbFile,
    PUBLIC_DIR: dir,
    ...env,
  });
  return createApp({
    config,
    store: store ?? new JsonFileStore(dbFile),
    logger: createLogger(config),
  });
}

async function readDb(): Promise<DbData> {
  return JSON.parse(await readFile(dbFile, "utf8")) as DbData;
}

async function readT1(): Promise<Template> {
  return (await readDb()).templates.find((t) => t.id === "t1")!;
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "api-edge-"));
  dbFile = path.join(dir, "db.json");
  const db: DbData = {
    templates: [
      {
        id: "t1",
        name: "Weekly menu",
        tree: [
          {
            key: "root",
            title: "root",
            value: "<p>{{a}}</p>",
            children: [{ key: "a", title: "{{a}}", value: "A" }],
          },
        ],
        elements: [
          { key: "el-1", title: "{{block}}", value: "<div>block</div>" },
          { key: "el-2", title: "{{other}}", value: "" },
        ],
        createdAt: SEED_TIME,
        updatedAt: SEED_TIME,
      },
      {
        id: "t2",
        name: "Second",
        tree: [],
        elements: [],
        createdAt: SEED_TIME,
        updatedAt: SEED_TIME,
      },
    ],
    sentEmails: [],
  };
  await writeFile(dbFile, JSON.stringify(db));
  app = buildApp();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("template id and name boundaries", () => {
  it("accepts a template id of exactly 128 allowed characters", async () => {
    const id = "a".repeat(128);
    expect(id).toHaveLength(128);
    const db = await readDb();
    db.templates[1]!.id = id;
    await writeFile(dbFile, JSON.stringify(db));
    await request(app).get(`/templates/${id}`).expect(200);
  });

  it("rejects a template id longer than 128 characters with 400", async () => {
    const res = await request(app)
      .get(`/templates/${"a".repeat(129)}`)
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "params", path: "templateId" });
  });

  it("accepts a template name of exactly 200 characters", async () => {
    await request(app)
      .post("/templates")
      .send({ name: "x".repeat(200) })
      .expect(201);
  });

  it("rejects a template name longer than 200 characters", async () => {
    const res = await request(app)
      .post("/templates")
      .send({ name: "x".repeat(201) })
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "body", path: "name" });
  });

  it("trims surrounding whitespace from template names", async () => {
    const res = await request(app).post("/templates").send({ name: "  padded  " }).expect(201);
    expect(res.body.name).toBe("padded");
  });

  it("rejects a non-string template name", async () => {
    const res = await request(app).post("/templates").send({ name: 123 }).expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a rename with a whitespace-only name and keeps the old name", async () => {
    await request(app).patch(T1).send({ name: "   " }).expect(400);
    expect((await readT1()).name).toBe("Weekly menu");
  });

  it("lists templates with equal timestamps newest-created first", async () => {
    const res = await request(app).get("/templates").expect(200);
    expect(res.body.map((t: { id: string }) => t.id)).toEqual(["t2", "t1"]);
  });
});

describe("element edge cases", () => {
  it("stores a missing value as an empty string and strips unknown fields", async () => {
    const res = await request(app)
      .post(`${T1}/elements`)
      .send({ key: "el-3", title: "{{x}}", extra: true })
      .expect(201);
    expect(res.body).toEqual({ key: "el-3", title: "{{x}}", value: "" });
  });

  it("trims the key when creating an element", async () => {
    const res = await request(app)
      .post(`${T1}/elements`)
      .send({ key: "  el-3 ", title: "{{x}}" })
      .expect(201);
    expect(res.body.key).toBe("el-3");
  });

  it("rejects a whitespace-only element key with 400", async () => {
    const res = await request(app)
      .post(`${T1}/elements`)
      .send({ key: "   ", title: "{{x}}" })
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "body", path: "key" });
  });

  it("updates only the title and keeps the value", async () => {
    await request(app).patch(`${T1}/elements/el-1`).send({ title: "{{renamed}}" }).expect(204);
    expect((await readT1()).elements[0]).toEqual({
      key: "el-1",
      title: "{{renamed}}",
      value: "<div>block</div>",
    });
  });

  it("updates only the value and keeps the title", async () => {
    await request(app).patch(`${T1}/elements/el-1`).send({ value: "new" }).expect(204);
    expect((await readT1()).elements[0]).toEqual({
      key: "el-1",
      title: "{{block}}",
      value: "new",
    });
  });

  it("requires at least one of title or value when updating", async () => {
    const before = await readFile(dbFile, "utf8");
    const res = await request(app).patch(`${T1}/elements/el-1`).send({}).expect(400);
    expect(res.body.error.details[0].message).toBe("At least one of title or value is required");
    expect(await readFile(dbFile, "utf8")).toBe(before);
  });

  it("rejects a whitespace-only element key in the URL with 400", async () => {
    const res = await request(app).delete(`${T1}/elements/%20`).expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "params", path: "key" });
  });

  it("removes only the targeted element", async () => {
    await request(app).delete(`${T1}/elements/el-1`).expect(204);
    expect((await readT1()).elements.map((e) => e.key)).toEqual(["el-2"]);
  });

  it("reports validation errors for params and body together", async () => {
    const res = await request(app)
      .post(`/templates/${encodeURIComponent("bad id")}/elements`)
      .send({ title: "{{x}}" })
      .expect(400);
    const locations = res.body.error.details.map((d: { location: string }) => d.location);
    expect(locations).toContain("params");
    expect(locations).toContain("body");
  });
});

describe("tree edge cases", () => {
  it("PUT /tree with an empty array clears the tree", async () => {
    await request(app).put(`${T1}/tree`).send({ treeData: [] }).expect(204);
    await request(app).get(`${T1}/tree`).expect(200, []);
  });

  it("PUT /tree stores a missing node value as an empty string", async () => {
    await request(app)
      .put(`${T1}/tree`)
      .send({ treeData: [{ key: "r", title: "root", children: [{ key: "c", title: "c" }] }] })
      .expect(204);
    await request(app)
      .get(`${T1}/tree`)
      .expect(200, [
        { key: "r", title: "root", value: "", children: [{ key: "c", title: "c", value: "" }] },
      ]);
  });

  it("PUT /tree rejects duplicate keys nested in different branches", async () => {
    const res = await request(app)
      .put(`${T1}/tree`)
      .send({
        treeData: [
          { key: "r1", title: "r1", children: [{ key: "dup", title: "d" }] },
          { key: "r2", title: "r2", children: [{ key: "dup", title: "d" }] },
        ],
      })
      .expect(409);
    expect(res.body.error).toMatchObject({
      code: "CONFLICT",
      message: 'Duplicate tree node key "dup"',
    });
  });

  it("POST /tree/nodes rejects a subtree that repeats a key inside itself", async () => {
    const res = await request(app)
      .post(`${T1}/tree/nodes`)
      .send({
        parentKey: "root",
        item: { key: "n", title: "n", children: [{ key: "n", title: "n" }] },
      })
      .expect(409);
    expect(res.body.error.message).toBe('Duplicate tree node key "n"');
    expect((await readT1()).tree[0]!.children!.map((n) => n.key)).toEqual(["a"]);
  });

  it("POST /tree/nodes rejects a subtree whose nested key already exists", async () => {
    const res = await request(app)
      .post(`${T1}/tree/nodes`)
      .send({
        parentKey: "root",
        item: { key: "n", title: "n", children: [{ key: "a", title: "a" }] },
      })
      .expect(409);
    expect(res.body.error.message).toBe('Tree node with key "a" already exists');
  });

  it("POST /tree/nodes rejects a whitespace-only parentKey with 400", async () => {
    const res = await request(app)
      .post(`${T1}/tree/nodes`)
      .send({ parentKey: "  ", item: { key: "n", title: "n" } })
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "body", path: "parentKey" });
  });

  it("deletes a node together with its descendants", async () => {
    await request(app).delete(`${T1}/tree/nodes/root`).expect(204);
    await request(app).get(`${T1}/tree`).expect(200, []);
  });
});

describe("sent email boundaries", () => {
  const send = (body: object) => request(app).post(`${T1}/send`).send(body);

  it("accepts exactly 50 recipients", async () => {
    const to = Array.from({ length: 50 }, (_, i) => `u${i}@example.com`);
    const res = await send({ to, subject: "Hi" }).expect(201);
    expect(res.body.to).toHaveLength(50);
  });

  it("accepts a subject of exactly 300 characters", async () => {
    await send({ to: ["a@example.com"], subject: "x".repeat(300) }).expect(201);
  });

  it("lists sent emails with equal timestamps newest-logged first", async () => {
    const db = await readDb();
    const entry = (id: string) => ({
      id,
      templateId: "t1",
      templateName: "Weekly menu",
      to: ["a@example.com"],
      subject: id,
      html: "<p></p>",
      status: "logged" as const,
      createdAt: SEED_TIME,
    });
    db.sentEmails.push(entry("first"), entry("second"));
    await writeFile(dbFile, JSON.stringify(db));
    const res = await request(app).get("/sent-emails").expect(200);
    expect(res.body.map((e: { id: string }) => e.id)).toEqual(["second", "first"]);
  });
});

describe("request id and error handling edge cases", () => {
  it.each([
    ["contains a space", "bad id!"],
    ["is longer than 128 characters", "a".repeat(129)],
  ])("replaces an incoming X-Request-Id that %s", async (_label, incoming) => {
    const res = await request(app).get("/health").set("X-Request-Id", incoming);
    expect(res.headers["x-request-id"]).not.toBe(incoming);
    expect(res.headers["x-request-id"]).toMatch(/^[\w-]{36}$/);
  });

  it("returns 400 BAD_REQUEST for a body that cannot be decoded", async () => {
    const res = await request(app)
      .post(`${T1}/elements`)
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "br")
      .send("{}")
      .expect(400);
    expect(res.body.error.code).toBe("BAD_REQUEST");
  });

  it("includes the stack in the 500 response in development", async () => {
    const broken: TemplateStore = {
      read: () => Promise.reject(new Error("disk on fire")),
      update: () => Promise.reject(new Error("disk on fire")),
    };
    const res = await request(buildApp(broken, { NODE_ENV: "development" }))
      .get(`${T1}/tree`)
      .expect(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(res.body.error.details.stack).toContain("disk on fire");
  });

  it("allows an origin from a comma-separated CORS_ORIGIN list", async () => {
    const restricted = buildApp(undefined, {
      CORS_ORIGIN: "http://a.test, http://b.test",
    });
    const allowed = await request(restricted).get("/health").set("Origin", "http://b.test");
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://b.test");
    const denied = await request(restricted).get("/health").set("Origin", "http://c.test");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
