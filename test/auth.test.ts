import path from "node:path";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/common/logger.js";
import { loadConfig } from "../src/config/env.js";
import { AuthService, hashToken } from "../src/modules/auth/auth.service.js";
import { createPgRepositories } from "../src/storage/pg-repositories.js";
import type { Repositories } from "../src/storage/repositories.js";
import { createTestDb, type TestDb } from "./helpers/db.js";
import { ADA, EVE, WORKSPACE_ID, as, seedWorkspace } from "./helpers/users.js";

const PASSWORD = "correct horse battery";
const BOB = { email: "bob@example.com", name: "Bob", password: PASSWORD };
const WORKSPACE = `/workspaces/${WORKSPACE_ID}`;
const OTHER_ID = "00000000-0000-4000-8000-0000000000bb";

let testDb: TestDb;
let repos: Repositories;
let app: Express;

function buildApp(env: Record<string, string> = {}): Express {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgres://unused",
    PUBLIC_DIR: path.join(import.meta.dirname, "..", "public"),
    ...env,
  });
  return createApp({ config, logger: createLogger(config), ...repos });
}

beforeAll(async () => {
  testDb = await createTestDb();
  repos = createPgRepositories(testDb.db);
});

beforeEach(async () => {
  await testDb.reset();
  await seedWorkspace(repos);
  await createTemplate("t1", WORKSPACE_ID);
  app = buildApp();
});

afterAll(async () => {
  await testDb.close();
});

async function createTemplate(id: string, workspaceId: string | null, value = "<p>Hi</p>") {
  await repos.templates.create({
    id,
    workspaceId,
    name: `Template ${id}`,
    tree: [{ key: "1", title: "root", value }],
    elements: [{ key: "el-1", title: "{{a}}", value: "A" }],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
}

const sessionCookie = (res: request.Response): string =>
  (res.get("Set-Cookie") ?? []).find((cookie) => cookie.startsWith("session=")) ?? "";

const code = (res: request.Response): unknown =>
  (res.body as { error?: { code?: string } }).error?.code;

describe("accounts", () => {
  it("registers, signs out and signs in again", async () => {
    const browser = request.agent(app);
    const registered = await browser.post("/auth/register").send(BOB).expect(201);
    expect(registered.body).toEqual({
      id: expect.any(String),
      email: "bob@example.com",
      name: "Bob",
    });
    await browser.get("/auth/me").expect(200, registered.body);

    await browser.post("/auth/logout").expect(204);
    await browser.get("/auth/me").expect(401);
    await browser.post("/auth/logout").expect(204);

    await browser
      .post("/auth/login")
      .send({ email: " Bob@Example.com ", password: PASSWORD })
      .expect(200, registered.body);
    await browser.get("/auth/me").expect(200);
  });

  it("ends the session on the server, not only in the browser", async () => {
    const res = await request(app).post("/auth/register").send(BOB).expect(201);
    const cookie = sessionCookie(res).split(";")[0]!;
    await request(app).post("/auth/logout").set("Cookie", cookie).expect(204);
    await request(app).get("/auth/me").set("Cookie", cookie).expect(401);
  });

  it("keeps the cookie away from scripts, and from HTTP in production", async () => {
    const cookie = sessionCookie(await request(app).post("/auth/register").send(BOB));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Expires=/);
    expect(cookie).not.toMatch(/Secure/);

    const production = buildApp({ NODE_ENV: "production" });
    const login = await request(production).post("/auth/login").send(BOB).expect(200);
    expect(sessionCookie(login)).toMatch(/Secure/);
  });

  it("stores neither the password nor the session token", async () => {
    const res = await request(app).post("/auth/register").send(BOB).expect(201);
    const token = sessionCookie(res).split(";")[0]!.replace("session=", "");
    expect((await repos.users.findByEmail(BOB.email))!.passwordHash).not.toContain(PASSWORD);
    expect(await repos.sessions.findUser(token)).toBeNull();
    expect(await repos.sessions.findUser(hashToken(token))).not.toBeNull();
  });

  it("allows one account per email, ignoring case", async () => {
    await request(app).post("/auth/register").send(BOB).expect(201);
    const res = await request(app)
      .post("/auth/register")
      .send({ ...BOB, email: "BOB@example.com" })
      .expect(409);
    expect(code(res)).toBe("CONFLICT");
  });

  it.each([
    [{ ...BOB, email: "nope" }, "email"],
    [{ ...BOB, name: "  " }, "name"],
    [{ ...BOB, password: "short" }, "password"],
    [{ ...BOB, password: "x".repeat(129) }, "password"],
  ])("rejects invalid registration data (%#)", async (body, field) => {
    const res = await request(app).post("/auth/register").send(body).expect(400);
    expect(res.body.error.details[0]).toMatchObject({ location: "body", path: field });
    expect(sessionCookie(res)).toBe("");
  });

  it("answers the same for a wrong password and an unknown email", async () => {
    await request(app).post("/auth/register").send(BOB).expect(201);
    const login = (email: string, password: string) =>
      request(app).post("/auth/login").send({ email, password }).expect(401);

    const wrong = await login(BOB.email, "wrong password");
    const unknown = await login("nobody@example.com", PASSWORD);
    expect(code(wrong)).toBe("INVALID_CREDENTIALS");
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
    expect(code(unknown)).toBe("INVALID_CREDENTIALS");
  });

  it("does not accept an expired session", async () => {
    await repos.sessions.create({
      tokenHash: hashToken("old"),
      userId: ADA.id,
      expiresAt: new Date(Date.now() - 1000),
    });
    const res = await request(app).get("/auth/me").set("Cookie", "session=old").expect(401);
    expect(code(res)).toBe("UNAUTHORIZED");
  });

  it("can turn registration off", async () => {
    const closed = buildApp({ REGISTRATION_ENABLED: "false" });
    const res = await request(closed).post("/auth/register").send(BOB).expect(403);
    expect(code(res)).toBe("REGISTRATION_DISABLED");
  });

  it("blocks an address after 20 failed logins", async () => {
    const attempt = () => request(app).post("/auth/login").send({ email: "x@example.com" });
    for (let i = 0; i < 20; i++) await attempt().expect(400);
    expect(code(await attempt().expect(429))).toBe("TOO_MANY_REQUESTS");
  });

  it("setPassword replaces the password and signs the user out everywhere", async () => {
    const browser = request.agent(app);
    await browser.post("/auth/register").send(BOB).expect(201);

    const auth = new AuthService(repos.users, repos.sessions);
    await auth.setPassword(BOB.email, "a new password");

    await browser.get("/auth/me").expect(401);
    await browser.post("/auth/login").send(BOB).expect(401);
    await browser
      .post("/auth/login")
      .send({ email: BOB.email, password: "a new password" })
      .expect(200);
    await expect(auth.setPassword("nobody@example.com", "a new password")).rejects.toThrow(
      "No account",
    );
  });
});

describe("requests from other origins", () => {
  it("lets allowed pages send the cookie", async () => {
    const res = await as(app).get("/workspaces").set("Origin", "http://localhost:3000").expect(200);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it.each(["https://evil.test", "http://localhost:9000", "null"])(
    "refuses changes from %s",
    async (origin) => {
      const res = await as(app).delete("/templates/t1").set("Origin", origin).expect(403);
      expect(code(res)).toBe("ORIGIN_NOT_ALLOWED");
      await as(app).get("/templates/t1").expect(200);
    },
  );
});

describe("public HTML links", () => {
  it("open without a session, sandboxed so that scripts in a template cannot run", async () => {
    await createTemplate("t2", WORKSPACE_ID, "<script>fetch('/workspaces')</script>");
    const res = await request(app).get("/generated/t2.html").expect(200);
    const policy = res.headers["content-security-policy"]!;
    expect(policy).toMatch(/^sandbox /);
    expect(policy).not.toMatch(/allow-scripts|allow-same-origin|allow-forms/);
  });
});

describe("workspaces", () => {
  const ids = async (user = ADA) =>
    ((await as(app, user).get("/workspaces").expect(200)).body as { id: string }[]).map(
      ({ id }) => id,
    );

  it("whoever creates a workspace is its admin", async () => {
    const res = await as(app, EVE).post("/workspaces").send({ name: " Studio " }).expect(201);
    expect(res.body).toMatchObject({ name: "Studio", role: "admin" });
    await as(app, EVE).get("/workspaces").expect(200, [res.body]);
    await as(app, EVE)
      .get(`/workspaces/${res.body.id}/members`)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject([{ userId: EVE.id, role: "admin" }]));
    // Ada does not see it.
    expect(await ids()).toEqual([WORKSPACE_ID]);
  });

  it("the admin renames and deletes it, with its templates and sent emails", async () => {
    await createTemplate("unassigned", null);
    const sent = await as(app)
      .post("/templates/t1/send")
      .send({ to: ["a@example.com"], subject: "Hi" })
      .expect(201);

    await as(app).patch(WORKSPACE).send({ name: "Bakery" }).expect(204);
    expect((await as(app).get("/workspaces")).body[0].name).toBe("Bakery");

    await as(app).delete(WORKSPACE).expect(204);
    expect(await ids()).toEqual([]);
    await expect(repos.templates.get("t1")).rejects.toThrow("not found");
    await expect(repos.sentEmails.get(sent.body.id)).rejects.toThrow("not found");
    // Rows of no workspace are not touched.
    await expect(repos.templates.get("unassigned")).resolves.toBeDefined();
  });

  it("the admin adds a registered user, who can then work with the templates", async () => {
    const res = await as(app)
      .post(`${WORKSPACE}/members`)
      .send({ email: "EVE@example.com" })
      .expect(201);
    expect(res.body).toEqual({
      userId: EVE.id,
      name: "Eve",
      email: "eve@example.com",
      role: "member",
      joinedAt: expect.any(String),
    });

    const eve = as(app, EVE);
    expect(await ids(EVE)).toEqual([WORKSPACE_ID]);
    await eve.patch("/templates/t1/tree/nodes/1").send({ value: "<p>Eve</p>" }).expect(204);
    await eve
      .post("/templates/t1/send")
      .send({ to: ["a@example.com"], subject: "Hi" })
      .expect(201);
    await eve.post(`${WORKSPACE}/templates`).send({ name: "Eve's" }).expect(201);
    await eve.get(`${WORKSPACE}/sent-emails`).expect(200);
    await eve.get(`${WORKSPACE}/members`).expect(200);
    await eve.delete("/templates/t1").expect(204);
  });

  it("explains why someone cannot be added", async () => {
    const add = (email: string) => as(app).post(`${WORKSPACE}/members`).send({ email });
    expect(code(await add("nobody@example.com").expect(404))).toBe("USER_NOT_FOUND");
    expect(code(await add(ADA.email).expect(409))).toBe("CONFLICT");
    await add("nope").expect(400);
  });

  it("members cannot manage the workspace", async () => {
    await repos.workspaces.addMember(WORKSPACE_ID, EVE.id, "member");
    const eve = as(app, EVE);
    for (const res of [
      await eve.patch(WORKSPACE).send({ name: "Mine" }),
      await eve.delete(WORKSPACE),
      await eve.post(`${WORKSPACE}/members`).send({ email: "x@example.com" }),
      await eve.delete(`${WORKSPACE}/members/${ADA.id}`),
    ]) {
      expect(res.status).toBe(403);
      expect(code(res)).toBe("FORBIDDEN");
    }
    expect(await repos.workspaces.roleIn(WORKSPACE_ID, ADA.id)).toBe("admin");
  });

  it("a removed member loses access at once", async () => {
    await repos.workspaces.addMember(WORKSPACE_ID, EVE.id, "member");
    await as(app, EVE).get("/templates/t1").expect(200);
    await as(app).delete(`${WORKSPACE}/members/${EVE.id}`).expect(204);
    await as(app, EVE).get("/templates/t1").expect(404);
    await as(app).delete(`${WORKSPACE}/members/${EVE.id}`).expect(404);
  });

  it("a member can leave, the admin cannot", async () => {
    await repos.workspaces.addMember(WORKSPACE_ID, EVE.id, "member");
    await as(app, EVE).delete(`${WORKSPACE}/members/${EVE.id}`).expect(204);
    expect(await ids(EVE)).toEqual([]);
    const res = await as(app).delete(`${WORKSPACE}/members/${ADA.id}`).expect(409);
    expect(code(res)).toBe("LAST_ADMIN");
  });

  it("rejects a malformed workspace id with 400", async () => {
    await as(app).get("/workspaces/nope/templates").expect(400);
  });
});

describe("outside the workspace everything looks missing", () => {
  const routes = [
    ["patch", WORKSPACE, { name: "x" }],
    ["delete", WORKSPACE],
    ["get", `${WORKSPACE}/members`],
    ["post", `${WORKSPACE}/members`, { email: EVE.email }],
    ["delete", `${WORKSPACE}/members/${EVE.id}`],
    ["get", `${WORKSPACE}/templates`],
    ["post", `${WORKSPACE}/templates`, { name: "x" }],
    ["get", `${WORKSPACE}/sent-emails`],
    ["get", "/templates/t1"],
    ["patch", "/templates/t1", { name: "x" }],
    ["delete", "/templates/t1"],
    ["get", "/templates/t1/tree"],
    ["put", "/templates/t1/tree", { treeData: [] }],
    ["post", "/templates/t1/tree/nodes", { parentKey: "1", item: { key: "k", title: "t" } }],
    ["patch", "/templates/t1/tree/nodes/1", { value: "x" }],
    ["delete", "/templates/t1/tree/nodes/1"],
    ["get", "/templates/t1/elements"],
    ["post", "/templates/t1/elements", { key: "k", title: "t" }],
    ["patch", "/templates/t1/elements/el-1", { value: "x" }],
    ["delete", "/templates/t1/elements/el-1"],
    ["post", "/templates/t1/generate"],
    ["post", "/templates/t1/send", { to: ["a@example.com"], subject: "Hi" }],
  ] as const;

  it.each(routes)("%s %s answers 404 and changes nothing", async (method, url, body?: object) => {
    const before = await repos.templates.get("t1");
    const res = await as(app, EVE)[method](url).send(body).expect(404);
    expect(code(res)).toBe("NOT_FOUND");
    expect(await repos.templates.get("t1")).toEqual(before);
    expect(await repos.sentEmails.list(WORKSPACE_ID)).toEqual([]);
    expect(await repos.workspaces.listMembers(WORKSPACE_ID)).toHaveLength(1);
  });

  it("another workspace's admin has no access either, also to sent emails", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    await repos.workspaces.create({ id: OTHER_ID, name: "Eve's", createdAt }, EVE.id);
    const sent = await as(app)
      .post("/templates/t1/send")
      .send({ to: ["a@example.com"], subject: "Hi" })
      .expect(201);
    const url = `/sent-emails/${sent.body.id}`;

    await as(app).get(url).expect(200);
    await as(app, EVE).get(url).expect(404);
    await as(app, EVE).get("/templates/t1").expect(404);
    await as(app, EVE).get(`/workspaces/${OTHER_ID}/templates`).expect(200, []);
    await as(app, EVE).get(`/workspaces/${OTHER_ID}/sent-emails`).expect(200, []);
  });

  it("nobody sees a template without a workspace", async () => {
    await createTemplate("unassigned", null);
    await as(app).get("/templates/unassigned").expect(404);
    const list = await as(app).get(`${WORKSPACE}/templates`).expect(200);
    expect((list.body as { id: string }[]).map(({ id }) => id)).toEqual(["t1"]);
  });
});
