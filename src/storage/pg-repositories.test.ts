import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../test/helpers/db.js";
import { WORKSPACE_ID, seedWorkspace } from "../../test/helpers/users.js";
import { NotFoundError } from "../common/errors.js";
import type { SentEmail, Template } from "./db.types.js";
import {
  PgSentEmailRepository,
  PgTemplateRepository,
  createPgRepositories,
} from "./pg-repositories.js";

const at = (day: string) => `2026-01-${day}T00:00:00.000Z`;

const template = (id: string, updatedAt = at("01")): Template => ({
  id,
  workspaceId: WORKSPACE_ID,
  name: `Template ${id}`,
  tree: [{ key: "1", title: "root", value: "<p>{{a}}</p>", children: [] }],
  elements: [{ key: "el-1", title: "{{a}}", value: "A" }],
  createdAt: at("01"),
  updatedAt,
});

const sentEmail = (id: string, createdAt = at("01")): SentEmail => ({
  id,
  templateId: "t1",
  templateName: "Template t1",
  to: ["a@example.com"],
  subject: "Hi",
  html: "<p>A</p>",
  status: "logged",
  createdAt,
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let testDb: TestDb;
let templates: PgTemplateRepository;
let sentEmails: PgSentEmailRepository;

beforeAll(async () => {
  testDb = await createTestDb();
  templates = new PgTemplateRepository(testDb.db);
  sentEmails = new PgSentEmailRepository(testDb.db);
});

beforeEach(async () => {
  await testDb.reset();
  await seedWorkspace(createPgRepositories(testDb.db));
});

afterAll(async () => {
  await testDb.close();
});

describe("PgTemplateRepository", () => {
  it("creates and reads a template back unchanged", async () => {
    await templates.create(template("t1"));
    expect(await templates.get("t1")).toEqual(template("t1"));
  });

  it("get throws NotFoundError for an unknown id", async () => {
    const error = await templates.get("nope").catch((err: unknown) => err);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ message: 'Template "nope" not found' });
  });

  it("lists the most recently changed first, the later-created first on equal timestamps", async () => {
    await templates.create(template("old", at("01")));
    await templates.create(template("tie-1", at("03")));
    await templates.create(template("new", at("05")));
    await templates.create(template("tie-2", at("03")));

    expect((await templates.list(WORKSPACE_ID)).map((t) => t.id)).toEqual([
      "new",
      "tie-2",
      "tie-1",
      "old",
    ]);
  });

  it("update saves the mutated template and returns the mutator's result", async () => {
    await templates.create(template("t1"));

    const result = await templates.update("t1", (t) => {
      t.name = "Renamed";
      t.tree = [];
      t.elements.push({ key: "el-2", title: "{{b}}", value: "B" });
      t.updatedAt = at("02");
      return "done";
    });

    expect(result).toBe("done");
    expect(await templates.get("t1")).toEqual({
      ...template("t1"),
      name: "Renamed",
      tree: [],
      elements: [...template("t1").elements, { key: "el-2", title: "{{b}}", value: "B" }],
      updatedAt: at("02"),
    });
  });

  it("update does not change the id or createdAt", async () => {
    await templates.create(template("t1"));
    await templates.update("t1", (t) => {
      t.id = "other";
      t.createdAt = at("09");
    });
    expect(await templates.get("t1")).toEqual(template("t1"));
  });

  it("update writes nothing when the mutator throws", async () => {
    await templates.create(template("t1"));
    await expect(
      templates.update("t1", (t) => {
        t.name = "Changed";
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await templates.get("t1")).toEqual(template("t1"));
  });

  it("update throws NotFoundError without calling the mutator for an unknown id", async () => {
    let called = false;
    await expect(
      templates.update("nope", () => {
        called = true;
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(called).toBe(false);
  });

  it("serializes concurrent updates of one template without losing writes", async () => {
    await templates.create({ ...template("t1"), elements: [] });

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        templates.update("t1", async (t) => {
          // Yield between read and write so that unserialized updates would overwrite each other.
          await new Promise((resolve) => setTimeout(resolve, 1));
          t.elements.push({ key: `el-${i}`, title: "t", value: "" });
        }),
      ),
    );

    expect((await templates.get("t1")).elements).toHaveLength(20);
  });

  it("keeps working after a failed update", async () => {
    await templates.create(template("t1"));
    await expect(templates.update("t1", () => Promise.reject(new Error("fail")))).rejects.toThrow(
      "fail",
    );
    await templates.update("t1", (t) => {
      t.name = "After";
    });
    expect((await templates.get("t1")).name).toBe("After");
  });

  it("delete removes the template, and throws NotFoundError for an unknown id", async () => {
    await templates.create(template("t1"));
    await templates.delete("t1");
    await expect(templates.get("t1")).rejects.toBeInstanceOf(NotFoundError);
    await expect(templates.delete("t1")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("PgSentEmailRepository", () => {
  it("adds an entry and reads it back with its html", async () => {
    await sentEmails.add(sentEmail(uuid(1)), WORKSPACE_ID);
    expect(await sentEmails.get(uuid(1))).toEqual(sentEmail(uuid(1)));
  });

  it("lists entries without html, the newest first, the later first on equal timestamps", async () => {
    await sentEmails.add(sentEmail(uuid(1), at("01")), WORKSPACE_ID);
    await sentEmails.add(sentEmail(uuid(2), at("03")), WORKSPACE_ID);
    await sentEmails.add(sentEmail(uuid(3), at("02")), WORKSPACE_ID);
    await sentEmails.add(sentEmail(uuid(4), at("03")), WORKSPACE_ID);

    const list = await sentEmails.list(WORKSPACE_ID);
    expect(list.map((e) => e.id)).toEqual([uuid(4), uuid(2), uuid(3), uuid(1)]);
    expect(list[3]).toEqual({ ...sentEmail(uuid(1), at("01")), html: undefined });
    expect(list[3]).not.toHaveProperty("html");
  });

  it.each(["nope", uuid(9)])("get throws NotFoundError for %s", async (id) => {
    await expect(sentEmails.get(id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps entries when their template is deleted", async () => {
    await templates.create(template("t1"));
    await sentEmails.add(sentEmail(uuid(1)), WORKSPACE_ID);
    await templates.delete("t1");
    expect(await sentEmails.list(WORKSPACE_ID)).toHaveLength(1);
  });
});
