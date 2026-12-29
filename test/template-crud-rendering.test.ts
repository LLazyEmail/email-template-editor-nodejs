import path from "node:path";
import type { Express } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { ConflictError } from "../src/common/errors.js";
import { createLogger } from "../src/common/logger.js";
import { loadConfig } from "../src/config/env.js";
import type { Template } from "../src/storage/db.types.js";
import { createPgRepositories } from "../src/storage/pg-repositories.js";
import type { Repositories, TemplateRepository } from "../src/storage/repositories.js";
import { createTestDb, type TestDb } from "./helpers/db.js";
import { ADA, EVE, WORKSPACE_ID, as, seedWorkspace } from "./helpers/users.js";

const NOW = "2026-01-02T03:04:05.000Z";
const SEED = "2026-01-01T00:00:00.000Z";
const OTHER_WORKSPACE = "00000000-0000-4000-8000-0000000000bb";
const TEMPLATES = `/workspaces/${WORKSPACE_ID}/templates`;
const OTHER_TEMPLATES = `/workspaces/${OTHER_WORKSPACE}/templates`;

let testDb: TestDb;
let repos: Repositories;
let app: Express;

function fixture(id = "t1", workspaceId = WORKSPACE_ID): Template {
  return {
    id,
    workspaceId,
    name: "Newsletter",
    tree: [
      {
        key: "root",
        title: "root",
        value: "<main>{{body}}</main>",
        children: [
          {
            key: "body",
            title: "{{body}}",
            value: "<p>{{greeting}}</p>",
            children: [{ key: "greeting", title: "{{greeting}}", value: "Привіт 👋 $& $$" }],
          },
        ],
      },
    ],
    elements: [{ key: "footer", title: "{{footer}}", value: "<footer>Footer</footer>" }],
    createdAt: SEED,
    updatedAt: SEED,
  };
}

function buildApp(
  overrides: Partial<TemplateRepository> = {},
  env: Record<string, string> = {},
): Express {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgres://unused",
    PUBLIC_DIR: path.join(import.meta.dirname, "..", "public"),
    ...env,
  });
  const templates: TemplateRepository = {
    list: (workspaceId) => repos.templates.list(workspaceId),
    get: (id) => repos.templates.get(id),
    create: (template) => repos.templates.create(template),
    update: (id, mutate) => repos.templates.update(id, mutate),
    delete: (id) => repos.templates.delete(id),
    ...overrides,
  };
  return createApp({ config, ...repos, templates, logger: createLogger(config) });
}

beforeAll(async () => {
  testDb = await createTestDb();
  repos = createPgRepositories(testDb.db);
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  await testDb.reset();
  await seedWorkspace(repos);
  await repos.workspaces.create(
    { id: OTHER_WORKSPACE, name: "Second workspace", createdAt: SEED },
    ADA.id,
  );
  await repos.templates.create(fixture());
  app = buildApp();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await testDb.close();
});

describe("template CRUD edge cases", () => {
  it("keeps templates with the same name separate and lists each workspace independently", async () => {
    const first = await as(app).post(TEMPLATES).send({ name: "Newsletter" }).expect(201);
    const second = await as(app).post(TEMPLATES).send({ name: "Newsletter" }).expect(201);
    const other = await as(app).post(OTHER_TEMPLATES).send({ name: "Newsletter" }).expect(201);

    const ids = [first.body.id, second.body.id, other.body.id, "t1"];
    expect(new Set(ids).size).toBe(4);

    const listed = await as(app).get(TEMPLATES).expect(200);
    expect((listed.body as Template[]).map((t) => t.id)).toEqual([
      second.body.id,
      first.body.id,
      "t1",
    ]);
    await as(app).get(OTHER_TEMPLATES).expect(200, [other.body]);

    await as(app)
      .delete(`/templates/${first.body.id as string}`)
      .expect(204);
    await as(app)
      .get(`/templates/${second.body.id as string}`)
      .expect(200, second.body);
    await as(app)
      .get(`/templates/${other.body.id as string}`)
      .expect(200, other.body);
  });

  it("records creation and rename times and ignores attempts to change stored content on rename", async () => {
    const created = await as(app).post(TEMPLATES).send({ name: "Draft" }).expect(201);
    const id = created.body.id as string;
    expect(await repos.templates.get(id)).toMatchObject({ createdAt: NOW, updatedAt: NOW });
    expect(created.body.createdAt).toBe(NOW);
    expect(created.body.updatedAt).toBe(NOW);

    const later = "2026-01-02T03:04:15.000Z";
    vi.setSystemTime(new Date(later));
    const renamed = await as(app)
      .patch("/templates/t1")
      .send({
        name: "  Шаблони 📨  ",
        id: "changed",
        workspaceId: OTHER_WORKSPACE,
        tree: [],
        elements: [],
        createdAt: later,
        updatedAt: SEED,
      })
      .expect(204);
    expect(renamed.text).toBe("");
    expect(await repos.templates.get("t1")).toEqual({
      ...fixture(),
      name: "Шаблони 📨",
      updatedAt: later,
    });
    await as(app).get(OTHER_TEMPLATES).expect(200, []);
  });

  it.each(["A", "x".repeat(200)])(
    "accepts a renamed template at the name boundary (%#)",
    async (name) => {
      await as(app)
        .patch("/templates/t1")
        .send({ name: `  ${name}  ` })
        .expect(204);
      expect((await repos.templates.get("t1")).name).toBe(name);
    },
  );

  it.each([
    {},
    { name: null },
    { name: false },
    { name: ["Newsletter"] },
    { name: "\n\t" },
    { name: "x".repeat(201) },
  ])("rejects an invalid rename without changing the template (%j)", async (body) => {
    const res = await as(app).patch("/templates/t1").send(body).expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ location: "body", path: "name" }),
    ]);
    expect(await repos.templates.get("t1")).toEqual(fixture());
  });

  it("returns an empty list after the last template is deleted, and a repeated delete is 404", async () => {
    const deleted = await as(app).delete("/templates/t1").expect(204);
    expect(deleted.text).toBe("");
    await as(app).get(TEMPLATES).expect(200, []);
    const repeated = await as(app).delete("/templates/t1").expect(404);
    expect(repeated.body.error.code).toBe("NOT_FOUND");
    await as(app).get("/templates/t1/tree").expect(404);
    await as(app).get("/templates/t1/elements").expect(404);
  });

  it("rejects unsupported methods on a template without changing it", async () => {
    for (const method of ["put", "post"] as const) {
      const res = await as(app)[method]("/templates/t1").send({ name: "Changed" }).expect(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
    expect(await repos.templates.get("t1")).toEqual(fixture());
  });

  it("lets a regular member create, rename and delete their workspace's templates", async () => {
    await repos.workspaces.addMember(WORKSPACE_ID, EVE.id, "member");
    const created = await as(app, EVE).post(TEMPLATES).send({ name: "Member draft" }).expect(201);
    const url = `/templates/${created.body.id as string}`;
    await as(app, EVE).patch(url).send({ name: "Member final" }).expect(204);
    const stored = await as(app).get(url).expect(200);
    expect(stored.body.name).toBe("Member final");
    await as(app, EVE).post(`${url}/generate`).expect(422);
    await as(app, EVE).post("/templates/t1/generate").expect(200);
    await as(app, EVE).delete(url).expect(204);
    await as(app).get(url).expect(404);
  });

  it("reads every template endpoint without changing stored content or timestamps", async () => {
    await as(app).get(TEMPLATES).expect(200);
    await as(app).head("/templates/t1").expect(200);
    await as(app).get("/templates/t1").expect(200);
    await as(app).post("/templates/t1/generate").expect(200);
    await request(app).get("/generated/t1.html").expect(200);
    expect(await repos.templates.get("t1")).toEqual(fixture());
    expect(await repos.sentEmails.list(WORKSPACE_ID)).toEqual([]);
  });
});

describe("template rendering endpoints", () => {
  it("builds the generated URL from the request host", async () => {
    await as(app)
      .post("/templates/t1/generate")
      .set("Host", "editor.example.test:8443")
      .expect(200, { url: "http://editor.example.test:8443/generated/t1.html" });
  });

  it.each([
    ["0", "http://editor.example.test/generated/t1.html"],
    ["1", "https://editor.example.test/generated/t1.html"],
  ])(
    "uses the forwarded protocol only with a trusted proxy (TRUST_PROXY=%s)",
    async (trust, url) => {
      const proxied = buildApp({}, { TRUST_PROXY: trust });
      await as(proxied)
        .post("/templates/t1/generate")
        .set("Host", "editor.example.test")
        .set("X-Forwarded-Proto", "https")
        .set("X-Forwarded-Host", "public.example.test")
        .expect(200, { url });
    },
  );

  it.each(["_", "Legacy_Template-01", "a".repeat(128)])(
    "renders a public template with the valid identifier %s",
    async (id) => {
      await repos.templates.create(fixture(id));
      await as(app)
        .post(`/templates/${id}/generate`)
        .set("Host", "editor.example.test")
        .expect(200, { url: `http://editor.example.test/generated/${id}.html` });
      await request(app)
        .get(`/generated/${id}.html`)
        .expect(200, "<main><p>Привіт 👋 $& $$</p></main>");
    },
  );

  it("returns rendered headers without a body for a public HEAD request", async () => {
    const full = await request(app).get("/generated/t1.html").expect(200);
    const head = await request(app).head("/generated/t1.html").expect(200);
    expect(head.text ?? "").toBe("");
    expect(head.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(head.headers["content-security-policy"]).toBe(
      "sandbox allow-popups allow-popups-to-escape-sandbox",
    );
    expect(head.headers.etag).toBe(full.headers.etag);
  });

  it("returns 304 for unchanged HTML and fresh HTML after the tree changes", async () => {
    const first = await request(app).get("/generated/t1.html").expect(200);
    const etag = first.headers.etag!;
    expect(etag).toBeTruthy();
    await request(app).get("/generated/t1.html").set("If-None-Match", etag).expect(304);

    await repos.templates.update("t1", (template) => {
      template.tree = [{ key: "root", title: "root", value: "<p>Updated</p>" }];
    });
    const changed = await request(app)
      .get("/generated/t1.html")
      .set("If-None-Match", etag)
      .expect(200, "<p>Updated</p>");
    expect(changed.headers.etag).not.toBe(etag);
  });

  it("returns JSON errors for cleared trees and recovers when a root is saved again", async () => {
    await repos.templates.update("t1", (template) => {
      template.tree = [];
    });
    const error = await request(app)
      .get("/generated/t1.html")
      .set("X-Request-Id", "render-empty")
      .expect(422);
    expect(error.headers["content-type"]).toContain("application/json");
    expect(error.headers["content-security-policy"]).toBeUndefined();
    expect(error.body).toEqual({
      error: {
        code: "TREE_EMPTY",
        message: "Template tree is empty, add a root element first",
        requestId: "render-empty",
      },
    });

    await repos.templates.update("t1", (template) => {
      template.tree = fixture().tree;
    });
    await as(app).post("/templates/t1/generate").expect(200);
    await request(app).get("/generated/t1.html").expect(200, "<main><p>Привіт 👋 $& $$</p></main>");
  });

  it("keeps separate rendering snapshots when a template is logged more than once", async () => {
    const send = () =>
      as(app)
        .post("/templates/t1/send")
        .send({ to: ["reader@example.test"], subject: "Weekly" })
        .expect(201);
    const first = await send();
    await repos.templates.update("t1", (template) => {
      template.tree = [{ key: "root", title: "root", value: "<p>Second version</p>" }];
      template.name = "Second newsletter";
    });
    const second = await send();

    const savedFirst = await as(app)
      .get(`/sent-emails/${first.body.id as string}`)
      .expect(200);
    const savedSecond = await as(app)
      .get(`/sent-emails/${second.body.id as string}`)
      .expect(200);
    expect(savedFirst.body).toMatchObject({
      templateName: "Newsletter",
      html: "<main><p>Привіт 👋 $& $$</p></main>",
    });
    expect(savedSecond.body).toMatchObject({
      templateName: "Second newsletter",
      html: "<p>Second version</p>",
    });
    expect(first.body).not.toHaveProperty("html");
  });
});

describe("template storage failures", () => {
  it.each([
    ["list", "get", TEMPLATES],
    ["create", "post", TEMPLATES],
    ["get", "get", "/templates/t1"],
    ["update", "patch", "/templates/t1"],
    ["delete", "delete", "/templates/t1"],
    ["get", "post", "/templates/t1/generate"],
    ["get", "get", "/generated/t1.html"],
  ] as const)(
    "hides a %s failure during %s %s and leaves stored templates unchanged",
    async (operation, method, url) => {
      const fail = async (): Promise<never> => {
        throw new Error("private database connection details");
      };
      const failing = buildApp({ [operation]: fail });
      const client = as(failing);
      const res = await client[method](url)
        .set("X-Request-Id", "template-storage-error")
        .send({ name: "Changed" })
        .expect(500);
      expect(res.headers["content-type"]).toContain("application/json");
      expect(res.body).toEqual({
        error: {
          code: "INTERNAL_ERROR",
          message: "Internal server error",
          requestId: "template-storage-error",
        },
      });
      expect(await repos.templates.list(WORKSPACE_ID)).toEqual([fixture()]);
    },
  );

  it("rolls back a rename transaction when the update fails after mutation", async () => {
    const failing = buildApp({
      update: (id, mutate) =>
        repos.templates.update(id, async (template) => {
          await mutate(template);
          throw new ConflictError("Template could not be renamed");
        }),
    });
    const res = await as(failing).patch("/templates/t1").send({ name: "Changed" }).expect(409);
    expect(res.body.error).toMatchObject({
      code: "CONFLICT",
      message: "Template could not be renamed",
    });
    expect(await repos.templates.get("t1")).toEqual(fixture());
  });

  it("returns 404 when a template disappears between the access check and the deletion", async () => {
    const racing = buildApp({
      delete: async (id) => {
        await repos.templates.delete(id);
        await repos.templates.delete(id);
      },
    });
    const res = await as(racing).delete("/templates/t1").expect(404);
    expect(res.body.error).toMatchObject({
      code: "NOT_FOUND",
      message: 'Template "t1" not found',
    });
  });
});
