import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DbData, Template } from "./db.types.js";
import { JsonFileStore, MIGRATED_TEMPLATE_NAME, StorageError } from "./json-file-store.js";

const template = (id: string): Template => ({
  id,
  name: `Template ${id}`,
  tree: [],
  elements: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const addTemplate = (id: string) => (data: DbData) => {
  data.templates.push(template(id));
};

describe("JsonFileStore", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "json-store-"));
    file = path.join(dir, "db.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const readFileJson = async () => JSON.parse(await readFile(file, "utf8")) as DbData;

  it("init creates the file with an empty structure", async () => {
    await new JsonFileStore(file).init();
    expect(await readFileJson()).toEqual({ templates: [], sentEmails: [] });
  });

  it("treats an empty file as an empty database", async () => {
    await writeFile(file, "  \n");
    expect(await new JsonFileStore(file).read()).toEqual({ templates: [], sentEmails: [] });
  });

  it("fills in missing collections of an existing file", async () => {
    await writeFile(file, JSON.stringify({ templates: [{ id: "t1", name: "One" }] }));
    const data = await new JsonFileStore(file).read();
    expect(data.sentEmails).toEqual([]);
    expect(data.templates[0]).toMatchObject({ id: "t1", name: "One", tree: [], elements: [] });
  });

  it("keeps unknown top-level keys", async () => {
    await writeFile(file, JSON.stringify({ templates: [], sentEmails: [], extra: { a: 1 } }));
    expect(await new JsonFileStore(file).read()).toMatchObject({ extra: { a: 1 } });
  });

  describe("migration from the single-template format (recipeTemplate)", () => {
    const tree = [{ key: "1", title: "root", value: "<p>{{a}}</p>", children: [] }];
    const options = [{ key: "el-1", title: "{{a}}", value: "A" }];

    it("turns recipeTemplate into one template and drops the old key", async () => {
      await writeFile(file, JSON.stringify({ recipeTemplate: { tree, options } }));
      await new JsonFileStore(file).init();

      const data = await readFileJson();
      expect(Object.keys(data).sort()).toEqual(["sentEmails", "templates"]);
      expect(data.sentEmails).toEqual([]);
      expect(data.templates).toHaveLength(1);
      const [migrated] = data.templates;
      expect(migrated).toMatchObject({ name: MIGRATED_TEMPLATE_NAME, tree, elements: options });
      expect(migrated!.id).toMatch(/^[\w-]{36}$/);
      expect(migrated!.createdAt).toBe(migrated!.updatedAt);
      expect(Number.isNaN(Date.parse(migrated!.createdAt))).toBe(false);
    });

    it("keeps the migrated id stable once written", async () => {
      await writeFile(file, JSON.stringify({ recipeTemplate: { tree, options } }));
      const store = new JsonFileStore(file);
      await store.init();
      const { id } = (await store.read()).templates[0]!;
      expect((await store.read()).templates[0]!.id).toBe(id);
    });

    it("fills in a partial recipeTemplate", async () => {
      await writeFile(file, JSON.stringify({ recipeTemplate: { tree } }));
      const data = await new JsonFileStore(file).read();
      expect(data.templates[0]).toMatchObject({ tree, elements: [] });
    });

    it("does not migrate when templates already exist", async () => {
      await writeFile(
        file,
        JSON.stringify({ templates: [template("t1")], recipeTemplate: { tree, options } }),
      );
      const data = await new JsonFileStore(file).read();
      expect(data.templates.map((t) => t.id)).toEqual(["t1"]);
    });
  });

  it("persists updates and returns the mutator's result", async () => {
    const store = new JsonFileStore(file);
    const result = await store.update((data) => {
      addTemplate("t1")(data);
      return "done";
    });
    expect(result).toBe("done");
    expect((await new JsonFileStore(file).read()).templates).toHaveLength(1);
  });

  it("does not write anything when the mutator throws", async () => {
    const store = new JsonFileStore(file);
    await store.init();
    await expect(
      store.update((data) => {
        addTemplate("t1")(data);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect((await store.read()).templates).toEqual([]);
  });

  it("serializes concurrent updates without losing writes", async () => {
    const store = new JsonFileStore(file);
    await Promise.all(Array.from({ length: 25 }, (_, i) => store.update(addTemplate(String(i)))));
    expect((await store.read()).templates).toHaveLength(25);
    expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("keeps working after a failed update", async () => {
    const store = new JsonFileStore(file);
    await expect(store.update(() => Promise.reject(new Error("fail")))).rejects.toThrow("fail");
    await store.update(addTemplate("t1"));
    expect((await store.read()).templates).toHaveLength(1);
  });

  it("raises StorageError for a corrupted file", async () => {
    await writeFile(file, "{not json");
    await expect(new JsonFileStore(file).read()).rejects.toBeInstanceOf(StorageError);
  });
});
