import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../src/common/logger.js";
import { ConflictError } from "../src/common/errors.js";
import { errorHandler } from "../src/common/middleware/error-handler.js";
import { notFound } from "../src/common/middleware/not-found.js";
import { requestId } from "../src/common/middleware/request-id.js";
import { validate } from "../src/common/middleware/validate.js";
import {
  requireSentEmailAccess,
  requireTemplateAccess,
  requireWorkspaceRole,
} from "../src/modules/workspaces/access.js";
import { WorkspacesController } from "../src/modules/workspaces/workspaces.controller.js";
import { createWorkspacesRouter } from "../src/modules/workspaces/workspaces.router.js";
import { workspaceParamsSchema } from "../src/modules/workspaces/workspaces.schemas.js";
import { WorkspacesService } from "../src/modules/workspaces/workspaces.service.js";
import type { User, Workspace, WorkspaceMember, WorkspaceRole } from "../src/storage/db.types.js";
import type { UserRepository, WorkspaceRepository } from "../src/storage/repositories.js";

const NOW = "2026-01-02T03:04:05.000Z";
const W1 = "00000000-0000-4000-8000-000000000001";
const W2 = "00000000-0000-4000-8000-000000000002";

function user(n: number, name: string): User {
  return {
    id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"),
    name,
    email: name.toLowerCase() + "@example.com",
    passwordHash: "test-password-hash",
    createdAt: NOW,
  };
}

const admin = user(101, "Admin");
const member = user(102, "Member");
const other = user(103, "Other");
const outsider = user(104, "Outsider");
const accounts = [admin, member, other, outsider];

function membership(person: User, role: WorkspaceRole): WorkspaceMember {
  return { userId: person.id, name: person.name, email: person.email, role, joinedAt: NOW };
}

let spaces: Map<string, { workspace: Workspace; members: WorkspaceMember[] }>;
let workspaces: WorkspaceRepository;
let users: UserRepository;
let service: WorkspacesService;
let app: Express;

function membersOf(id: string): WorkspaceMember[] {
  return spaces.get(id)?.members ?? [];
}

function buildApp(): Express {
  const instance = express();
  instance.use(requestId(), express.json());
  // Use fixed test users to exercise the workspace routes independently of session storage.
  instance.use((req, _res, next) => {
    req.user = accounts.find((account) => account.id === req.get("X-Test-User"));
    next();
  });
  instance.use(
    "/workspaces/:workspaceId",
    validate({ params: workspaceParamsSchema }),
    requireWorkspaceRole(workspaces, "member"),
  );
  instance.use(
    "/workspaces",
    createWorkspacesRouter(
      new WorkspacesController(service),
      requireWorkspaceRole(workspaces, "admin"),
    ),
  );
  instance.get("/templates/:templateId", requireTemplateAccess(workspaces), (_req, res) => {
    res.sendStatus(204);
  });
  instance.get("/sent-emails/:id", requireSentEmailAccess(workspaces), (_req, res) => {
    res.sendStatus(204);
  });
  instance.use(notFound());
  instance.use(
    errorHandler({
      logger: createLogger({ logLevel: "silent", nodeEnv: "test" }),
      exposeStack: false,
    }),
  );
  return instance;
}

const path = (id = W1) => "/workspaces/" + id;

function as(person: User) {
  const client = request(app);
  return {
    get: (url: string) =>
      client.get(url).set("X-Test-User", person.id).set("X-Request-Id", "test-request"),
    post: (url: string) =>
      client.post(url).set("X-Test-User", person.id).set("X-Request-Id", "test-request"),
    patch: (url: string) =>
      client.patch(url).set("X-Test-User", person.id).set("X-Request-Id", "test-request"),
    delete: (url: string) =>
      client.delete(url).set("X-Test-User", person.id).set("X-Request-Id", "test-request"),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  spaces = new Map([
    [
      W1,
      {
        workspace: { id: W1, name: "First", createdAt: NOW },
        members: [membership(admin, "admin"), membership(member, "member")],
      },
    ],
    [
      W2,
      {
        workspace: { id: W2, name: "Second", createdAt: NOW },
        members: [membership(outsider, "admin"), membership(admin, "member")],
      },
    ],
  ]);

  workspaces = {
    create: vi.fn(async (workspace: Workspace, adminId: string) => {
      const creator = accounts.find((account) => account.id === adminId)!;
      spaces.set(workspace.id, { workspace, members: [membership(creator, "admin")] });
    }),
    listOfUser: vi.fn(async (userId: string) =>
      [...spaces.values()].flatMap(({ workspace, members }) => {
        const found = members.find((item) => item.userId === userId);
        return found ? [{ ...workspace, role: found.role }] : [];
      }),
    ),
    rename: vi.fn(async (id: string, name: string) => {
      spaces.get(id)!.workspace = { ...spaces.get(id)!.workspace, name };
    }),
    delete: vi.fn(async (id: string) => {
      spaces.delete(id);
    }),
    listMembers: vi.fn(async (id: string) => [...membersOf(id)]),
    addMember: vi.fn(async (id: string, userId: string, role: WorkspaceRole) => {
      const members = membersOf(id);
      if (members.some((item) => item.userId === userId)) {
        throw new ConflictError("Already a member");
      }
      members.push(
        membership(
          accounts.find((account) => account.id === userId)!,
          role,
        ),
      );
    }),
    removeMember: vi.fn(async (id: string, userId: string) => {
      const space = spaces.get(id)!;
      space.members = space.members.filter((item) => item.userId !== userId);
    }),
    roleIn: vi.fn(
      async (id: string, userId: string) =>
        membersOf(id).find((item) => item.userId === userId)?.role ?? null,
    ),
    roleForTemplate: vi.fn(async (templateId: string, userId: string) =>
      templateId === "template-1" ? workspaces.roleIn(W1, userId) : null,
    ),
    roleForSentEmail: vi.fn(async (emailId: string, userId: string) =>
      emailId === "email-1" ? workspaces.roleIn(W1, userId) : null,
    ),
  };
  users = {
    create: vi.fn(async () => {}),
    findByEmail: vi.fn(
      async (email: string) => accounts.find((account) => account.email === email) ?? null,
    ),
    setPasswordHash: vi.fn(async () => {}),
  };
  service = new WorkspacesService(workspaces, users);
  app = buildApp();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("workspace creation and renaming", () => {
  it.each(["A", "n".repeat(100)])("accepts a valid name length (%#)", async (name) => {
    const created = await as(outsider)
      .post("/workspaces")
      .send({ name: "  " + name + "  ", id: W1, role: "member" })
      .expect(201);
    expect(created.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name,
      role: "admin",
      createdAt: NOW,
    });
    expect(created.body.id).not.toBe(W1);

    const renamed = await as(admin)
      .patch(path())
      .send({ name: " " + name + " ", id: W2 })
      .expect(204);
    expect(renamed.text).toBe("");
    expect(workspaces.rename).toHaveBeenCalledWith(W1, name);
  });

  it.each([
    { label: "empty", body: { name: "" } },
    { label: "whitespace", body: { name: " \t\n " } },
    { label: "too long", body: { name: "n".repeat(101) } },
    { label: "non-string", body: { name: 42 } },
    { label: "null", body: { name: null } },
    { label: "missing", body: {} },
  ])("rejects a $label name without writing", async ({ body }) => {
    const responses = [
      await as(admin).post("/workspaces").send(body).expect(400),
      await as(admin).patch(path()).send(body).expect(400),
    ];
    for (const res of responses) {
      expect(res.body).toEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: [{ location: "body", path: "name", message: expect.any(String) }],
          requestId: "test-request",
        },
      });
    }
    expect(workspaces.create).not.toHaveBeenCalled();
    expect(workspaces.rename).not.toHaveBeenCalled();
  });

  it("checks the admin role in the workspace named by the request", async () => {
    await as(admin).delete(path(W2)).expect(403);
    await as(member).patch(path()).send({ name: "" }).expect(403);
    expect(workspaces.delete).not.toHaveBeenCalled();
    expect(workspaces.rename).not.toHaveBeenCalled();

    await as(outsider).delete(path(W2)).expect(204);
    await as(outsider)
      .get(path(W2) + "/members")
      .expect(404);
    expect(spaces.has(W1)).toBe(true);
  });
});

describe("workspace membership", () => {
  it("normalizes the email and never grants an admin role requested in the body", async () => {
    await as(admin)
      .post(path() + "/members")
      .send({ email: "  OTHER@Example.COM ", role: "admin", userId: outsider.id })
      .expect(201, membership(other, "member"));
    expect(users.findByEmail).toHaveBeenCalledWith("other@example.com");
    expect(workspaces.addMember).toHaveBeenCalledWith(W1, other.id, "member");

    const list = await as(other)
      .get(path() + "/members")
      .expect(200);
    expect(list.body).toEqual([
      membership(admin, "admin"),
      membership(member, "member"),
      membership(other, "member"),
    ]);
  });

  it.each([{}, { email: "" }, { email: 123 }, { email: "a".repeat(250) + "@example.com" }])(
    "rejects invalid member input before looking up an account (%#)",
    async (body) => {
      const res = await as(admin)
        .post(path() + "/members")
        .send(body)
        .expect(400);
      expect(res.body.error.details).toEqual([
        { location: "body", path: "email", message: expect.any(String) },
      ]);
      expect(users.findByEmail).not.toHaveBeenCalled();
      expect(workspaces.addMember).not.toHaveBeenCalled();
    },
  );

  it("rejects a malformed member id without removing anyone", async () => {
    const res = await as(admin)
      .delete(path() + "/members/not-a-uuid")
      .expect(400);
    expect(res.body.error.details).toEqual([
      { location: "params", path: "userId", message: "userId must be a UUID" },
    ]);
    expect(workspaces.removeMember).not.toHaveBeenCalled();
  });

  it("reports a conflict if the added member disappears before the response", async () => {
    vi.mocked(workspaces.listMembers).mockResolvedValueOnce([membership(admin, "admin")]);
    await as(admin)
      .post(path() + "/members")
      .send({ email: other.email })
      .expect(409, {
        error: {
          code: "CONFLICT",
          message: "The member was removed again",
          requestId: "test-request",
        },
      });
  });

  it("limits member additions per user across workspaces", async () => {
    for (let i = 0; i < 15; i++) {
      await as(admin)
        .post(path() + "/members")
        .send({})
        .expect(400);
    }
    // Make the same user an admin of a second workspace to verify the shared limit.
    spaces.get(W2)!.members = [membership(admin, "admin"), membership(outsider, "member")];
    for (let i = 0; i < 15; i++) {
      await as(admin)
        .post(path(W2) + "/members")
        .send({})
        .expect(400);
    }
    const blocked = await as(admin)
      .post(path() + "/members")
      .send({ email: other.email })
      .expect(429);
    expect(blocked.body).toEqual({
      error: {
        code: "TOO_MANY_REQUESTS",
        message: "Too many attempts. Try again later.",
        requestId: "test-request",
      },
    });
    expect(blocked.headers["ratelimit-policy"]).toBe("30;w=900");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.headers["x-ratelimit-limit"]).toBeUndefined();
    expect(users.findByEmail).not.toHaveBeenCalled();

    spaces.get(W2)!.members = [membership(outsider, "admin")];
    await as(outsider)
      .post(path(W2) + "/members")
      .send({ email: other.email })
      .expect(201);
    await as(admin)
      .get(path() + "/members")
      .expect(200);
  });

  it("prevents a member from removing another member, even an unknown one", async () => {
    for (const target of [admin, other]) {
      const res = await as(member)
        .delete(path() + "/members/" + target.id)
        .expect(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    }
    expect(workspaces.removeMember).not.toHaveBeenCalled();
  });

  it("protects the admin and removes only the membership in the selected workspace", async () => {
    const res = await as(admin)
      .delete(path() + "/members/" + admin.id)
      .expect(409);
    expect(res.body.error).toMatchObject({ code: "LAST_ADMIN", requestId: "test-request" });
    expect(workspaces.removeMember).not.toHaveBeenCalled();

    await as(outsider)
      .delete(path(W2) + "/members/" + admin.id)
      .expect(204);
    expect(await workspaces.roleIn(W2, admin.id)).toBeNull();
    expect(await workspaces.roleIn(W1, admin.id)).toBe("admin");
  });
});

describe("workspace resource access", () => {
  it.each([
    { url: "/templates/template-1", notFound: 'Template "template-1" not found' },
    { url: "/sent-emails/email-1", notFound: 'Sent email "email-1" not found' },
  ])("applies membership changes immediately to $url", async ({ url, notFound: message }) => {
    await as(admin).get(url).expect(204);
    await as(member).get(url).expect(204);
    const denied = {
      error: { code: "NOT_FOUND", message, requestId: "test-request" },
    };
    await as(outsider).get(url).expect(404, denied);

    await as(member)
      .delete(path() + "/members/" + member.id)
      .expect(204);
    await as(member).get(url).expect(404, denied);
  });

  it("propagates storage failures as a generic error without granting access", async () => {
    vi.mocked(workspaces.roleIn).mockRejectedValueOnce(new Error("internal storage details"));
    await as(admin)
      .patch(path())
      .send({ name: "Changed" })
      .expect(500, {
        error: {
          code: "INTERNAL_ERROR",
          message: "Internal server error",
          requestId: "test-request",
        },
      });
    expect(workspaces.rename).not.toHaveBeenCalled();
  });
});
