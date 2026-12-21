import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DbData } from "./db.types.js";
import { JsonFileStore } from "./json-file-store.js";

describe("JsonFileStore: tolerant loading of unexpected file contents", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "json-store-normalize-"));
    file = path.join(dir, "db.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const load = async (contents: unknown): Promise<DbData> => {
    await writeFile(file, JSON.stringify(contents));
    return new JsonFileStore(file).read();
  };

  it("returns an empty database when the file does not exist yet", async () => {
    expect(await new JsonFileStore(path.join(dir, "missing.json")).read()).toEqual({
      templates: [],
      sentEmails: [],
    });
  });

  it.each([
    ["an array", [1, 2]],
    ["null", null],
    ["a string", "text"],
    ["a number", 42],
  ])("treats valid JSON that is %s as an empty database", async (_label, contents) => {
    expect(await load(contents)).toEqual({ templates: [], sentEmails: [] });
  });

  it("treats non-array collections as empty", async () => {
    expect(await load({ templates: {}, sentEmails: "none" })).toEqual({
      templates: [],
      sentEmails: [],
    });
  });

  it("drops non-object template entries and repairs non-array tree/elements", async () => {
    const data = await load({
      templates: [1, null, { id: "a" }, { id: "b", tree: {}, elements: "x" }],
    });
    expect(data.templates).toEqual([
      { id: "a", tree: [], elements: [] },
      { id: "b", tree: [], elements: [] },
    ]);
  });

  it("does not migrate a legacy recipeTemplate that is not an object", async () => {
    expect(await load({ recipeTemplate: "x" })).toEqual({
      recipeTemplate: "x",
      templates: [],
      sentEmails: [],
    });
  });

  it("returns an independent snapshot, so callers cannot mutate stored data", async () => {
    const store = new JsonFileStore(file);
    await store.update((data) => {
      data.templates.push({
        id: "a",
        name: "A",
        tree: [],
        elements: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
    });
    const snapshot = await store.read();
    snapshot.templates.length = 0;
    expect((await store.read()).templates).toHaveLength(1);
  });

  it("runs async mutators and persists their changes", async () => {
    const store = new JsonFileStore(file);
    const count = await store.update(async (data) => {
      await Promise.resolve();
      data.sentEmails.push({
        id: "s1",
        templateId: "a",
        templateName: "A",
        to: ["a@example.com"],
        subject: "Hi",
        html: "<p>Hi</p>",
        status: "logged",
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      return data.sentEmails.length;
    });
    expect(count).toBe(1);
    expect((await new JsonFileStore(file).read()).sentEmails).toHaveLength(1);
  });
});
