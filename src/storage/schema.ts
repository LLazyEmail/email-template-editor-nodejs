import { bigint, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Element, TreeNode } from "./db.types.js";

/**
 * Postgres tables (Drizzle). After changing this file run `npm run db:generate` and commit the
 * new migration in drizzle/; the server applies pending migrations on startup.
 */

/** One row per template; its tree and elements are stored whole, as in the `Template` type. */
export const templates = pgTable(
  "templates",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    tree: jsonb("tree").$type<TreeNode[]>().notNull(),
    elements: jsonb("elements").$type<Element[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    /** Insertion order: breaks ties between equal timestamps (later row first). */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [index("templates_updated_at_idx").on(table.updatedAt.desc(), table.seq.desc())],
);

/**
 * The sent-emails log. `template_id` has no foreign key on purpose: entries outlive the template.
 */
export const sentEmails = pgTable(
  "sent_emails",
  {
    id: uuid("id").primaryKey(),
    templateId: text("template_id").notNull(),
    templateName: text("template_name").notNull(),
    to: jsonb("to").$type<string[]>().notNull(),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    status: text("status").$type<"logged">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [index("sent_emails_created_at_idx").on(table.createdAt.desc(), table.seq.desc())],
);
