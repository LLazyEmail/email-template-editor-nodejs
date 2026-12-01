import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  createEmptyDb,
  type DbData,
  type Element,
  type SentEmail,
  type Template,
  type TreeNode,
} from "./db.types.js";
import type { TemplateStore } from "./template-store.js";

export class StorageError extends Error {
  override name = "StorageError";
}

/** Stores everything in a single JSON file; older formats are migrated on load (see normalize). */
export class JsonFileStore implements TemplateStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  /** Creates the file with an empty structure if it does not exist yet. */
  async init(): Promise<void> {
    await this.update(() => undefined);
  }

  async read(): Promise<DbData> {
    return this.load();
  }

  update<T>(mutate: (data: DbData) => T | Promise<T>): Promise<T> {
    const run = async () => {
      const data = await this.load();
      const result = await mutate(data);
      await this.save(data);
      return result;
    };
    const next = this.queue.then(run, run);
    // Keep the chain alive even if this update fails.
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async load(): Promise<DbData> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return createEmptyDb();
      throw err;
    }

    if (raw.trim() === "") return createEmptyDb();

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new StorageError(`Storage file ${this.filePath} contains invalid JSON`, { cause: err });
    }
    return normalize(parsed);
  }

  private async save(data: DbData): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(data, null, 2));
      await rename(tmp, this.filePath);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }
}

/** Name of the template that the single pre-v3 template (`recipeTemplate`) becomes. */
export const MIGRATED_TEMPLATE_NAME = "Default template";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const arrayOr = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/**
 * Brings older or partial files to the current shape:
 * - the pre-v3 `recipeTemplate: { tree, options }` becomes one template named "Default template"
 *   (its `options` become the template's `elements`) and the old key is dropped;
 * - missing collections are filled in; unknown top-level keys are kept.
 */
function normalize(parsed: unknown): DbData {
  if (!isObject(parsed)) return createEmptyDb();

  const { recipeTemplate, ...rest } = parsed;
  let templates: unknown = rest.templates;
  let legacy: Json = {};

  if (!Array.isArray(templates) && isObject(recipeTemplate)) {
    const now = new Date().toISOString();
    templates = [
      {
        id: randomUUID(),
        name: MIGRATED_TEMPLATE_NAME,
        tree: recipeTemplate.tree,
        elements: recipeTemplate.options,
        createdAt: now,
        updatedAt: now,
      },
    ];
  } else if (recipeTemplate !== undefined) {
    // Not migrated (templates already exist): keep it rather than lose data silently.
    legacy = { recipeTemplate };
  }

  return {
    ...rest,
    ...legacy,
    templates: arrayOr<unknown>(templates)
      .filter(isObject)
      .map((template) => ({
        ...(template as unknown as Template),
        tree: arrayOr<TreeNode>(template.tree),
        elements: arrayOr<Element>(template.elements),
      })),
    sentEmails: arrayOr<SentEmail>(rest.sentEmails),
  };
}
