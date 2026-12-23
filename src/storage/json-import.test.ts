import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../test/helpers/db.js";
import { WORKSPACE_ID, seedWorkspace } from "../../test/helpers/users.js";
import { assignWorkspace, countUnassigned, listWorkspaces } from "./assign-workspace.js";
import type { Template } from "./db.types.js";
import { MIGRATED_TEMPLATE_NAME, importData, normalize } from "./json-import.js";
import {
  PgSentEmailRepository,
  PgTemplateRepository,
  createPgRepositories,
} from "./pg-repositories.js";

const NOW = "2026-02-01T00:00:00.000Z";
const SENT_ID = "00000000-0000-4000-8000-000000000001";

const template = (id: string): Template => ({
  id,
  workspaceId: null,
  name: `Template ${id}`,
  tree: [],
  elements: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createTestDb();
});

beforeEach(async () => {
  await testDb.reset();
});

afterAll(async () => {
  await testDb.close();
});

/** Imported templates have no workspace; gives them one and lists it. */
async function assignedTemplates() {
  await seedWorkspace(createPgRepositories(testDb.db));
  await assignWorkspace(testDb.db, WORKSPACE_ID);
  return new PgTemplateRepository(testDb.db).list(WORKSPACE_ID);
}

describe("normalize", () => {
  const tree = [{ key: "1", title: "root", value: "<p>{{a}}</p>", children: [] }];
  const options = [{ key: "el-1", title: "{{a}}", value: "A" }];

  it("turns the pre-v3 recipeTemplate into one 'Default template'", () => {
    const data = normalize({ recipeTemplate: { tree, options } }, NOW);

    expect(data.sentEmails).toEqual([]);
    expect(data.templates).toEqual([
      {
        workspaceId: null,
        id: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/),
        name: MIGRATED_TEMPLATE_NAME,
        tree,
        elements: options,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
  });

  it("gives the same recipeTemplate the same id every time", () => {
    const id = (value: unknown) => normalize(value).templates[0]!.id;
    expect(id({ recipeTemplate: { tree, options } })).toBe(
      id({ recipeTemplate: { tree, options } }),
    );
    expect(id({ recipeTemplate: { tree, options } })).not.toBe(id({ recipeTemplate: { tree } }));
  });

  it("fills in a partial recipeTemplate", () => {
    expect(normalize({ recipeTemplate: { tree } }).templates[0]).toMatchObject({
      tree,
      elements: [],
    });
  });

  it("does not migrate recipeTemplate when templates already exist", () => {
    const data = normalize({ templates: [template("t1")], recipeTemplate: { tree, options } });
    expect(data.templates.map((t) => t.id)).toEqual(["t1"]);
  });

  it("fills in missing collections and fields", () => {
    expect(normalize({ templates: [{ id: "t1" }] }, NOW)).toEqual({
      templates: [
        {
          id: "t1",
          workspaceId: null,
          name: "Untitled template",
          tree: [],
          elements: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      sentEmails: [],
    });
  });

  it("drops templates without an id and log entries whose id is not a UUID", () => {
    const data = normalize({
      templates: [{ name: "No id" }, "junk", template("t1")],
      sentEmails: [{ id: "not-a-uuid" }, { id: SENT_ID, to: ["a@example.com"], createdAt: NOW }],
    });
    expect(data.templates.map((t) => t.id)).toEqual(["t1"]);
    expect(data.sentEmails).toEqual([
      {
        id: SENT_ID,
        templateId: "",
        templateName: "",
        to: ["a@example.com"],
        subject: "",
        html: "",
        status: "logged",
        createdAt: NOW,
      },
    ]);
  });

  it.each([null, [], "text", 42])("treats %j as an empty database", (value) => {
    expect(normalize(value)).toEqual({ templates: [], sentEmails: [] });
  });
});

describe("importData", () => {
  it("imports a pre-v3 file as 'Default template', and adds nothing when run again", async () => {
    const file = {
      recipeTemplate: {
        tree: [{ key: "1", title: "root", value: "<p></p>", children: [] }],
        options: [{ key: "el-1", title: "{{a}}", value: "A" }],
      },
      sentEmails: [
        {
          id: SENT_ID,
          templateId: "old",
          templateName: "Old",
          to: ["a@example.com"],
          subject: "Hi",
          html: "<p>Hi</p>",
          status: "logged",
          createdAt: NOW,
        },
      ],
    };

    expect(await importData(testDb.db, normalize(file))).toEqual({ templates: 1, sentEmails: 1 });
    expect(await importData(testDb.db, normalize(file))).toEqual({ templates: 0, sentEmails: 0 });

    const templates = await assignedTemplates();
    expect(templates).toHaveLength(1);
    expect(templates[0]).toMatchObject({
      name: MIGRATED_TEMPLATE_NAME,
      tree: file.recipeTemplate.tree,
      elements: file.recipeTemplate.options,
    });
    expect(await new PgSentEmailRepository(testDb.db).get(SENT_ID)).toEqual(file.sentEmails[0]);
  });

  it("keeps rows that already exist", async () => {
    const repo = new PgTemplateRepository(testDb.db);
    await repo.create({ ...template("t1"), name: "Edited in the app" });

    const imported = await importData(testDb.db, {
      templates: [template("t1"), template("t2")],
      sentEmails: [],
    });

    expect(imported).toEqual({ templates: 1, sentEmails: 0 });
    expect((await repo.get("t1")).name).toBe("Edited in the app");
  });

  it("keeps the old order of templates with equal timestamps", async () => {
    await importData(testDb.db, {
      templates: [template("first"), template("second")],
      sentEmails: [],
    });
    const ids = (await assignedTemplates()).map((t) => t.id);
    expect(ids).toEqual(["second", "first"]);
  });
});

describe("assignWorkspace", () => {
  const file = {
    templates: [template("t1"), template("t2")],
    sentEmails: [
      {
        id: SENT_ID,
        templateId: "t1",
        templateName: "Template t1",
        to: ["a@example.com"],
        subject: "Hi",
        html: "<p>Hi</p>",
        status: "logged" as const,
        createdAt: NOW,
      },
    ],
  };

  it("moves only the rows without a workspace", async () => {
    const repos = createPgRepositories(testDb.db);
    await seedWorkspace(repos);
    await repos.templates.create({ ...template("mine"), workspaceId: WORKSPACE_ID });
    await importData(testDb.db, file);
    expect(await countUnassigned(testDb.db)).toEqual({ templates: 2, sentEmails: 1 });

    expect(await assignWorkspace(testDb.db, WORKSPACE_ID)).toEqual({ templates: 2, sentEmails: 1 });

    expect(await countUnassigned(testDb.db)).toEqual({ templates: 0, sentEmails: 0 });
    expect(await repos.templates.list(WORKSPACE_ID)).toHaveLength(3);
    expect(await repos.sentEmails.list(WORKSPACE_ID)).toHaveLength(1);
  });

  it("changes nothing for an unknown workspace, also when the id is not a UUID", async () => {
    await importData(testDb.db, file);
    await expect(assignWorkspace(testDb.db, "nope")).rejects.toThrow('Workspace "nope" not found');
    expect(await countUnassigned(testDb.db)).toEqual({ templates: 2, sentEmails: 1 });
  });

  it("lists the workspaces with their admin", async () => {
    await seedWorkspace(createPgRepositories(testDb.db));
    expect(await listWorkspaces(testDb.db)).toEqual([
      { id: WORKSPACE_ID, name: "Kitchen", adminEmail: "ada@example.com" },
    ]);
  });
});
