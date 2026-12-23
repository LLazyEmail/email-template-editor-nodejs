import { createHash } from "node:crypto";
import type { Database } from "./database.js";
import type { DbData, Element, SentEmail, Template, TreeNode } from "./db.types.js";
import { sentEmails, templates } from "./schema.js";

/**
 * Import of the old file storage (db.json) into Postgres. Used by `npm run db:import-json`.
 * Older and partial files are brought to the current shape first (see normalize).
 */

/** Name of the template that the single pre-v3 template (`recipeTemplate`) becomes. */
export const MIGRATED_TEMPLATE_NAME = "Default template";

const UNTITLED_TEMPLATE_NAME = "Untitled template";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const arrayOr = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

const stringOr = (value: unknown, fallback: string): string =>
  typeof value === "string" && value !== "" ? value : fallback;

const timestampOr = (value: unknown, fallback: string): string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : fallback;

/**
 * The same content always gets the same id, so importing one pre-v3 file twice does not create
 * the "Default template" twice.
 */
function contentId(value: unknown): string {
  const hex = createHash("sha256").update(JSON.stringify(value)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Brings an older or partial db.json to the current shape:
 * - the pre-v3 `recipeTemplate: { tree, options }` becomes one template named "Default template"
 *   (its `options` become the template's `elements`), unless the file already has `templates`;
 * - missing collections, trees, elements, names and timestamps are filled in;
 * - templates without an id and log entries whose id is not a UUID are dropped.
 */
export function normalize(parsed: unknown, now = new Date().toISOString()): DbData {
  if (!isObject(parsed)) return { templates: [], sentEmails: [] };

  const { recipeTemplate } = parsed;
  let rawTemplates: unknown = parsed.templates;

  if (!Array.isArray(rawTemplates) && isObject(recipeTemplate)) {
    rawTemplates = [
      {
        id: contentId(recipeTemplate),
        name: MIGRATED_TEMPLATE_NAME,
        tree: recipeTemplate.tree,
        elements: recipeTemplate.options,
        createdAt: now,
        updatedAt: now,
      },
    ];
  }

  return {
    templates: arrayOr<unknown>(rawTemplates)
      .filter(isObject)
      .filter((template) => typeof template.id === "string" && template.id !== "")
      .map((template): Template => {
        const createdAt = timestampOr(template.createdAt, now);
        return {
          id: template.id as string,
          workspaceId: null,
          name: stringOr(template.name, UNTITLED_TEMPLATE_NAME),
          tree: arrayOr<TreeNode>(template.tree),
          elements: arrayOr<Element>(template.elements),
          createdAt,
          updatedAt: timestampOr(template.updatedAt, createdAt),
        };
      }),
    sentEmails: arrayOr<unknown>(parsed.sentEmails)
      .filter(isObject)
      .filter((entry) => typeof entry.id === "string" && UUID_PATTERN.test(entry.id))
      .map((entry): SentEmail => ({
        id: entry.id as string,
        templateId: stringOr(entry.templateId, ""),
        templateName: stringOr(entry.templateName, ""),
        to: arrayOr<string>(entry.to),
        subject: stringOr(entry.subject, ""),
        html: stringOr(entry.html, ""),
        status: "logged",
        createdAt: timestampOr(entry.createdAt, now),
      })),
  };
}

export interface ImportResult {
  templates: number;
  sentEmails: number;
}

/**
 * Inserts the data in one transaction. Rows whose id already exists are left as they are, so
 * running the import again adds nothing. Returns how many rows were inserted.
 * Rows are inserted in file order, which keeps the old tie-break of equal timestamps.
 */
export async function importData(db: Database, data: DbData): Promise<ImportResult> {
  return db.transaction(async (tx) => {
    let importedTemplates = 0;
    for (const template of data.templates) {
      const inserted = await tx
        .insert(templates)
        .values({
          ...template,
          createdAt: new Date(template.createdAt),
          updatedAt: new Date(template.updatedAt),
        })
        .onConflictDoNothing()
        .returning({ id: templates.id });
      importedTemplates += inserted.length;
    }

    let importedSentEmails = 0;
    for (const entry of data.sentEmails) {
      const inserted = await tx
        .insert(sentEmails)
        .values({ ...entry, createdAt: new Date(entry.createdAt) })
        .onConflictDoNothing()
        .returning({ id: sentEmails.id });
      importedSentEmails += inserted.length;
    }

    return { templates: importedTemplates, sentEmails: importedSentEmails };
  });
}
