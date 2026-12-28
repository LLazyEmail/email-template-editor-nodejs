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

const SEED_TIME = "2026-01-01T00:00:00.000Z";
const T1 = "/templates/t1";

let dir: string;
let dbFile: string;
let app: Express;

function buildApp(env: Record<string, string> = {}): Express {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DB_FILE: dbFile,
    PUBLIC_DIR: path.join(dir, "public"),
    ...env,
  });
  return createApp({ config, store: new JsonFileStore(dbFile), logger: createLogger(config) });
}

async function readDb(): Promise<DbData> {
  return JSON.parse(await readFile(dbFile, "utf8")) as DbData;
}

async function readTemplate(id: string): Promise<Template> {
  const template = (await readDb()).templates.find((item) => item.id === id);
  if (!template) throw new Error("Template " + id + " is not in db.json");
  return template;
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "validation-test-"));
  dbFile = path.join(dir, "db.json");
  const db: DbData = {
    templates: [
      {
        id: "t1",
        name: "Weekly menu",
        tree: [
          {
            key: "root",
            title: "Root",
            value: "<html>{{body}}</html>",
            children: [{ key: "body", title: "{{body}}", value: "<p>Hello</p>" }],
          },
        ],
        elements: [{ key: "el-1", title: "{{block}}", value: "<div>block</div>" }],
        createdAt: SEED_TIME,
        updatedAt: SEED_TIME,
      },
      {
        id: "empty",
        name: "Empty template",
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

type Issue = { location: string; path: string; message: string };

function issuesOf(body: unknown): Issue[] {
  return (body as { error: { details: Issue[] } }).error.details;
}

describe("request body parsing", () => {
  it.each(["null", "5", '"text"', "true"])(
    "rejects the JSON primitive %s with 400 INVALID_JSON (strict JSON parsing)",
    async (raw) => {
      const res = await request(app)
        .post("/templates")
        .set("Content-Type", "application/json")
        .send(raw)
        .expect(400);
      expect(res.body.error).toMatchObject({
        code: "INVALID_JSON",
        message: "Request body is not valid JSON",
      });
    },
  );

  it("rejects a JSON array body with 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/templates")
      .send([{ name: "x" }])
      .expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "", message: "Invalid input: expected object, received array" },
    ]);
  });

  it("treats an empty body sent as JSON like a missing body", async () => {
    const res = await request(app)
      .post("/templates")
      .set("Content-Type", "application/json")
      .send("")
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "name",
        message: "Invalid input: expected string, received undefined",
      },
    ]);
  });

  it.each(["text/plain", "application/vnd.api+json"])(
    "does not parse a body sent as %s, so required fields are reported missing",
    async (contentType) => {
      const res = await request(app)
        .post("/templates")
        .set("Content-Type", contentType)
        .send('{"name":"x"}')
        .expect(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(issuesOf(res.body)[0]).toMatchObject({ location: "body", path: "name" });
      expect((await readDb()).templates).toHaveLength(2);
    },
  );

  it.each(["utf-8", "UTF-8"])("accepts JSON with charset=%s", async (charset) => {
    await request(app)
      .post("/templates")
      .set("Content-Type", "application/json; charset=" + charset)
      .send('{"name":"Charset"}')
      .expect(201);
  });

  it("returns 415 BAD_REQUEST for an unsupported JSON charset", async () => {
    const res = await request(app)
      .post("/templates")
      .set("Content-Type", "application/json; charset=iso-8859-1")
      .send('{"name":"x"}')
      .expect(415);
    expect(res.body.error).toMatchObject({
      code: "BAD_REQUEST",
      message: 'unsupported charset "ISO-8859-1"',
    });
  });

  it("returns 415 BAD_REQUEST for an unsupported content encoding", async () => {
    const res = await request(app)
      .post(T1 + "/elements")
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "compress")
      .send("{}")
      .expect(415);
    expect(res.body.error).toMatchObject({
      code: "BAD_REQUEST",
      message: 'unsupported content encoding "compress"',
    });
  });
});

describe("malformed URL encoding in path parameters", () => {
  it.each([
    "/templates/%E0%A4%A",
    "/templates/%2",
    "/templates/t1/tree/nodes/%ZZ",
    "/templates/t1/elements/%E0%A4%A",
    "/sent-emails/%E0%A4%A",
  ])("GET %s returns 400 BAD_REQUEST instead of 500", async (url) => {
    const res = await request(app).get(url).expect(400);
    expect(res.body.error).toMatchObject({
      code: "BAD_REQUEST",
      message: "Malformed URL encoding in request path",
    });
    expect(res.body.error.details).toBeUndefined();
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
  });

  it("returns 400 for writes with a malformed escape too, without changing data", async () => {
    const before = await readDb();
    await request(app).delete("/templates/t1/tree/nodes/%ZZ").expect(400);
    await request(app).patch("/templates/%E0%A4%A").send({ name: "x" }).expect(400);
    expect(await readDb()).toEqual(before);
  });

  it("does not leak a stack trace for a malformed escape in development", async () => {
    const res = await request(buildApp({ NODE_ENV: "development" }))
      .get("/templates/%ZZ")
      .expect(400);
    expect(res.body.error.details).toBeUndefined();
  });

  it("still decodes valid escapes, including encoded slashes and unicode", async () => {
    const res = await request(app)
      .patch(T1 + "/tree/nodes/" + encodeURIComponent("a/b"))
      .send({ title: "x" })
      .expect(404);
    expect(res.body.error.message).toBe('Tree node "a/b" not found');

    const unicode = await request(app)
      .patch(T1 + "/tree/nodes/" + encodeURIComponent("ключ"))
      .send({ title: "x" })
      .expect(404);
    expect(unicode.body.error.message).toBe('Tree node "ключ" not found');
  });
});

describe("routing edge cases", () => {
  it.each([
    ["put", "/templates"],
    ["delete", "/templates"],
    ["get", T1 + "/tree/nodes"],
    ["get", T1 + "/generate"],
    ["get", T1 + "/send"],
  ] as const)("%s %s is a JSON 404 naming the method and path", async (method, url) => {
    const res = await request(app)[method](url).expect(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
      message: "Route " + method.toUpperCase() + " " + url + " not found",
    });
  });

  it("matches routes case-insensitively and ignores a trailing slash", async () => {
    const lower = await request(app).get("/templates").expect(200);
    await request(app).get("/TEMPLATES").expect(200, lower.body);
    await request(app).get("/templates/").expect(200, lower.body);
  });

  it("ignores unknown query parameters", async () => {
    const plain = await request(app).get("/templates").expect(200);
    await request(app).get("/templates?limit=1&sort=name").expect(200, plain.body);
  });

  it("answers HEAD /health with 200", async () => {
    await request(app).head("/health").expect(200);
  });

  it("returns the JSON 404 for a missing static file", async () => {
    const res = await request(app).get("/generated/missing.html").expect(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("reuses an incoming X-Request-Id that contains dots", async () => {
    const res = await request(app).get("/health").set("X-Request-Id", "trace.42_a-b");
    expect(res.headers["x-request-id"]).toBe("trace.42_a-b");
  });
});

describe("templates: validation and not-found errors", () => {
  it.each([
    ["get", "/templates/nope"],
    ["delete", "/templates/nope"],
    ["get", "/templates/nope/tree"],
    ["get", "/templates/nope/elements"],
    ["post", "/templates/nope/generate"],
  ] as const)("%s %s returns 404 for an unknown template", async (method, url) => {
    const res = await request(app)[method](url).expect(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
      message: 'Template "nope" not found',
    });
  });

  it("PATCH and nested writes on an unknown template return 404 and write nothing", async () => {
    const before = await readDb();
    await request(app).patch("/templates/nope").send({ name: "x" }).expect(404);
    await request(app).put("/templates/nope/tree").send({ treeData: [] }).expect(404);
    await request(app).post("/templates/nope/elements").send({ key: "k", title: "t" }).expect(404);
    await request(app)
      .post("/templates/nope/send")
      .send({ to: ["a@example.com"], subject: "s" })
      .expect(404);
    expect(await readDb()).toEqual(before);
  });

  it.each(["t1.json", "шаблон", "a b", "a".repeat(129)])(
    "rejects the template id %j with 400 before looking it up",
    async (id) => {
      const res = await request(app)
        .get("/templates/" + encodeURIComponent(id))
        .expect(400);
      expect(issuesOf(res.body)).toEqual([
        {
          location: "params",
          path: "templateId",
          message: "templateId must be 1-128 letters, digits, '_' or '-'",
        },
      ]);
    },
  );

  it("reports a non-string name with the received type", async () => {
    const res = await request(app).post("/templates").send({ name: 5 }).expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "name",
        message: "Invalid input: expected string, received number",
      },
    ]);
  });

  it("ignores client-supplied id, tree and timestamps when creating a template", async () => {
    const res = await request(app)
      .post("/templates")
      .send({
        name: "Client",
        id: "chosen-by-client",
        tree: [{ key: "x", title: "x", value: "x" }],
        createdAt: SEED_TIME,
      })
      .expect(201);
    expect(res.body.id).not.toBe("chosen-by-client");
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.createdAt).not.toBe(SEED_TIME);
    expect(Object.keys(res.body).sort()).toEqual(["createdAt", "id", "name", "updatedAt"]);
    const stored = await readTemplate(res.body.id);
    expect(stored.tree).toEqual([]);
  });

  it("ignores a client-supplied id when renaming", async () => {
    await request(app).patch(T1).send({ name: "Renamed", id: "other" }).expect(204);
    const stored = await readTemplate("t1");
    expect(stored).toMatchObject({ id: "t1", name: "Renamed" });
  });
});

describe("tree: validation details", () => {
  it("rejects treeData that is not an array", async () => {
    const res = await request(app)
      .put(T1 + "/tree")
      .send({ treeData: {} })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "treeData",
        message: "Invalid input: expected array, received object",
      },
    ]);
  });

  it("reports the path of a node missing its title", async () => {
    const res = await request(app)
      .put(T1 + "/tree")
      .send({ treeData: [{ key: "a" }] })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "treeData.0.title",
        message: "Invalid input: expected string, received undefined",
      },
    ]);
  });

  it("reports deeply nested paths with indexes", async () => {
    const res = await request(app)
      .put(T1 + "/tree")
      .send({
        treeData: [
          {
            key: "a",
            title: "t",
            children: [{ key: "b", title: "t", children: [{ key: "c", title: null }] }],
          },
        ],
      })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "treeData.0.children.0.children.0.title",
        message: "Invalid input: expected string, received null",
      },
    ]);
  });

  it.each([
    ["null", null, "Invalid input: expected object, received null"],
    ["a string", "node", "Invalid input: expected object, received string"],
  ])("rejects a node that is %s", async (_label, node, message) => {
    const res = await request(app)
      .put(T1 + "/tree")
      .send({ treeData: [node] })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([{ location: "body", path: "treeData.0", message }]);
  });

  it("rejects children that are not an array and keys that are not strings", async () => {
    const children = await request(app)
      .put(T1 + "/tree")
      .send({ treeData: [{ key: "a", title: "t", children: {} }] })
      .expect(400);
    expect(issuesOf(children.body)[0]).toMatchObject({ path: "treeData.0.children" });

    const key = await request(app)
      .put(T1 + "/tree")
      .send({ treeData: [{ key: 1, title: "t" }] })
      .expect(400);
    expect(issuesOf(key.body)[0]).toMatchObject({
      path: "treeData.0.key",
      message: "Invalid input: expected string, received number",
    });
  });

  it("lists every invalid node in one response and leaves the tree unchanged", async () => {
    const before = (await readTemplate("t1")).tree;
    const res = await request(app)
      .put(T1 + "/tree")
      .send({
        treeData: [{ key: "", title: "t" }, { key: "b" }, { key: " ", title: 3 }],
      })
      .expect(400);
    expect(issuesOf(res.body).map((issue) => issue.path)).toEqual([
      "treeData.0.key",
      "treeData.1.title",
      "treeData.2.key",
      "treeData.2.title",
    ]);
    expect((await readTemplate("t1")).tree).toEqual(before);
  });

  it("trims node keys and strips unknown node properties when saving", async () => {
    await request(app)
      .put(T1 + "/tree")
      .send({ treeData: [{ key: "  a  ", title: "t", extra: 1, children: [] }] })
      .expect(204);
    expect((await readTemplate("t1")).tree).toEqual([
      { key: "a", title: "t", value: "", children: [] },
    ]);
  });

  it("POST /tree/nodes requires item", async () => {
    const res = await request(app)
      .post(T1 + "/tree/nodes")
      .send({ parentKey: "root" })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "item",
        message: "Invalid input: expected object, received undefined",
      },
    ]);
  });

  it("PATCH /tree/nodes/:key reports an empty patch at the body root", async () => {
    const res = await request(app)
      .patch(T1 + "/tree/nodes/root")
      .send({})
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "", message: "At least one of title or value is required" },
    ]);
  });

  it("PATCH /tree/nodes/:key rejects non-string fields", async () => {
    const res = await request(app)
      .patch(T1 + "/tree/nodes/root")
      .send({ title: 1 })
      .expect(400);
    expect(issuesOf(res.body)[0]).toMatchObject({
      path: "title",
      message: "Invalid input: expected string, received number",
    });
  });

  it("PATCH /tree/nodes/:key accepts empty strings for title and value", async () => {
    await request(app)
      .patch(T1 + "/tree/nodes/body")
      .send({ title: "", value: "" })
      .expect(204);
    expect((await readTemplate("t1")).tree[0]!.children![0]).toMatchObject({
      title: "",
      value: "",
    });
  });

  it("rejects a whitespace-only :key in the URL", async () => {
    const res = await request(app)
      .delete(T1 + "/tree/nodes/%20%20")
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "params", path: "key", message: "key must not be empty" },
    ]);
  });

  it("collects params and body issues together", async () => {
    const res = await request(app).patch("/templates/bad.id/tree/nodes/%20").send({}).expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "params",
        path: "templateId",
        message: "templateId must be 1-128 letters, digits, '_' or '-'",
      },
      { location: "params", path: "key", message: "key must not be empty" },
      { location: "body", path: "", message: "At least one of title or value is required" },
    ]);
  });
});

describe("elements: validation details", () => {
  it("requires title when creating an element", async () => {
    const res = await request(app)
      .post(T1 + "/elements")
      .send({ key: "k" })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      {
        location: "body",
        path: "title",
        message: "Invalid input: expected string, received undefined",
      },
    ]);
  });

  it("rejects a non-string value", async () => {
    const res = await request(app)
      .post(T1 + "/elements")
      .send({ key: "k", title: "t", value: 1 })
      .expect(400);
    expect(issuesOf(res.body)[0]).toMatchObject({
      path: "value",
      message: "Invalid input: expected string, received number",
    });
  });

  it("treats a key that only differs by surrounding whitespace as a duplicate (409)", async () => {
    const res = await request(app)
      .post(T1 + "/elements")
      .send({ key: " el-1 ", title: "dup" })
      .expect(409);
    expect(res.body.error).toMatchObject({
      code: "CONFLICT",
      message: 'Element with key "el-1" already exists',
    });
    expect((await readTemplate("t1")).elements).toHaveLength(1);
  });

  it("does not allow changing an element's key through PATCH", async () => {
    await request(app)
      .patch(T1 + "/elements/el-1")
      .send({ key: "renamed", title: "New" })
      .expect(204);
    expect((await readTemplate("t1")).elements).toEqual([
      { key: "el-1", title: "New", value: "<div>block</div>" },
    ]);
  });

  it("rejects null patch fields", async () => {
    const res = await request(app)
      .patch(T1 + "/elements/el-1")
      .send({ title: null })
      .expect(400);
    expect(issuesOf(res.body)[0]).toMatchObject({
      path: "title",
      message: "Invalid input: expected string, received null",
    });
  });

  it("does not pollute Object.prototype through a __proto__ field", async () => {
    await request(app)
      .post(T1 + "/elements")
      .set("Content-Type", "application/json")
      .send('{"key":"p","title":"t","__proto__":{"polluted":true}}')
      .expect(201);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const created = (await readTemplate("t1")).elements.find((item) => item.key === "p");
    expect(created).toEqual({ key: "p", title: "t", value: "" });
  });
});

describe("sent emails: validation and errors", () => {
  const send = (id = "t1") => request(app).post("/templates/" + id + "/send");

  it("requires at least one recipient", async () => {
    const res = await send().send({ to: [], subject: "s" }).expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "to", message: "At least one recipient is required" },
    ]);
  });

  it("rejects more than 50 recipients", async () => {
    const to = Array.from({ length: 51 }, (_, i) => "user" + i + "@example.com");
    const res = await send().send({ to, subject: "s" }).expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "to", message: "At most 50 recipients" },
    ]);
  });

  it("requires to to be an array", async () => {
    const res = await send().send({ to: "a@example.com", subject: "s" }).expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "to", message: "Invalid input: expected array, received string" },
    ]);
  });

  it("reports every invalid recipient by index", async () => {
    const res = await send()
      .send({ to: ["nope", "ok@example.com", "also bad"], subject: "s" })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "to.0", message: "Invalid email address" },
      { location: "body", path: "to.2", message: "Invalid email address" },
    ]);
  });

  it("does not trim recipients, so padded addresses are invalid", async () => {
    const res = await send()
      .send({ to: [" a@example.com "], subject: "s" })
      .expect(400);
    expect(issuesOf(res.body)[0]).toMatchObject({
      path: "to.0",
      message: "Invalid email address",
    });
  });

  it("reports recipient and subject problems together", async () => {
    const res = await send()
      .send({ to: ["nope"], subject: "x".repeat(301) })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "to.0", message: "Invalid email address" },
      {
        location: "body",
        path: "subject",
        message: "Too big: expected string to have <=300 characters",
      },
    ]);
  });

  it("rejects a whitespace-only subject", async () => {
    const res = await send()
      .send({ to: ["a@example.com"], subject: "   " })
      .expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "body", path: "subject", message: "subject must not be empty" },
    ]);
  });

  it("trims the subject, keeps duplicate and mixed-case recipients, and strips extra fields", async () => {
    const res = await send()
      .send({
        to: ["a@example.com", "a@example.com", "A+b@Example.COM"],
        subject: "  Hello  ",
        html: "<b>ignored</b>",
      })
      .expect(201);
    expect(res.body).toMatchObject({
      templateId: "t1",
      templateName: "Weekly menu",
      to: ["a@example.com", "a@example.com", "A+b@Example.COM"],
      subject: "Hello",
      status: "logged",
    });
    expect(res.body.html).toBeUndefined();
    const stored = (await readDb()).sentEmails[0]!;
    expect(stored.html).toBe("<html><p>Hello</p></html>");
  });

  it("validates the body before checking that the template exists", async () => {
    const res = await send("nope")
      .send({ to: ["nope"], subject: "s" })
      .expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 422 TREE_EMPTY for an empty tree and logs nothing", async () => {
    const res = await send("empty")
      .send({ to: ["a@example.com"], subject: "s" })
      .expect(422);
    expect(res.body.error).toMatchObject({
      code: "TREE_EMPTY",
      message: "Template tree is empty, add a root element first",
    });
    expect((await readDb()).sentEmails).toEqual([]);
  });

  it("rejects a whitespace-only sent-email id", async () => {
    const res = await request(app).get("/sent-emails/%20").expect(400);
    expect(issuesOf(res.body)).toEqual([
      { location: "params", path: "id", message: "id must not be empty" },
    ]);
  });

  it("returns 404 for an unknown sent-email id", async () => {
    const res = await request(app).get("/sent-emails/zzz").expect(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
      message: 'Sent email "zzz" not found',
    });
  });
});
