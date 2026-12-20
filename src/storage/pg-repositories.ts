import { desc, eq } from "drizzle-orm";
import { NotFoundError } from "../common/errors.js";
import type { Database } from "./database.js";
import type { SentEmail, Template } from "./db.types.js";
import type { SentEmailRepository, SentEmailSummary, TemplateRepository } from "./repositories.js";
import { sentEmails, templates } from "./schema.js";

type TemplateRow = typeof templates.$inferSelect;

const toTemplate = (row: TemplateRow): Template => ({
  id: row.id,
  name: row.name,
  tree: row.tree,
  elements: row.elements,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const toTemplateRow = (template: Template) => ({
  id: template.id,
  name: template.name,
  tree: template.tree,
  elements: template.elements,
  createdAt: new Date(template.createdAt),
  updatedAt: new Date(template.updatedAt),
});

const templateNotFound = (id: string) => new NotFoundError(`Template "${id}" not found`);

export class PgTemplateRepository implements TemplateRepository {
  constructor(private readonly db: Database) {}

  async list(): Promise<Template[]> {
    const rows = await this.db
      .select()
      .from(templates)
      .orderBy(desc(templates.updatedAt), desc(templates.seq));
    return rows.map(toTemplate);
  }

  async get(id: string): Promise<Template> {
    const [row] = await this.db.select().from(templates).where(eq(templates.id, id));
    if (!row) throw templateNotFound(id);
    return toTemplate(row);
  }

  async create(template: Template): Promise<void> {
    await this.db.insert(templates).values(toTemplateRow(template));
  }

  update<T>(id: string, mutate: (template: Template) => T | Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      // FOR UPDATE: a concurrent update of the same template waits until this one commits.
      const [row] = await tx.select().from(templates).where(eq(templates.id, id)).for("update");
      if (!row) throw templateNotFound(id);

      const template = toTemplate(row);
      // A throw here rolls the transaction back: nothing is written.
      const result = await mutate(template);
      // The id and createdAt are not meant to change.
      await tx
        .update(templates)
        .set({
          name: template.name,
          tree: template.tree,
          elements: template.elements,
          updatedAt: new Date(template.updatedAt),
        })
        .where(eq(templates.id, id));
      return result;
    });
  }

  async delete(id: string): Promise<void> {
    const deleted = await this.db
      .delete(templates)
      .where(eq(templates.id, id))
      .returning({ id: templates.id });
    if (deleted.length === 0) throw templateNotFound(id);
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sentEmailNotFound = (id: string) => new NotFoundError(`Sent email "${id}" not found`);

/** Every column of a log entry except html and seq. */
const summaryColumns = {
  id: sentEmails.id,
  templateId: sentEmails.templateId,
  templateName: sentEmails.templateName,
  to: sentEmails.to,
  subject: sentEmails.subject,
  status: sentEmails.status,
  createdAt: sentEmails.createdAt,
};

export class PgSentEmailRepository implements SentEmailRepository {
  constructor(private readonly db: Database) {}

  async add(entry: SentEmail): Promise<void> {
    await this.db.insert(sentEmails).values({ ...entry, createdAt: new Date(entry.createdAt) });
  }

  async list(): Promise<SentEmailSummary[]> {
    const rows = await this.db
      .select(summaryColumns)
      .from(sentEmails)
      .orderBy(desc(sentEmails.createdAt), desc(sentEmails.seq));
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  async get(id: string): Promise<SentEmail> {
    // Ids are UUIDs; anything else cannot exist (and Postgres would reject it as a uuid).
    if (!UUID_PATTERN.test(id)) throw sentEmailNotFound(id);
    const [row] = await this.db
      .select({ ...summaryColumns, html: sentEmails.html })
      .from(sentEmails)
      .where(eq(sentEmails.id, id));
    if (!row) throw sentEmailNotFound(id);
    return { ...row, createdAt: row.createdAt.toISOString() };
  }
}
