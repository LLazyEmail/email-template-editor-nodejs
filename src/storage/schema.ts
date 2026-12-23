import {
  bigint,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { Element, TreeNode, WorkspaceRole } from "./db.types.js";

/**
 * Postgres tables (Drizzle). After changing this file run `npm run db:generate` and commit the
 * new migration in drizzle/; the server applies pending migrations on startup.
 */

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  /** Always lowercase (the schemas normalize it), so the unique constraint ignores case. */
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

/** Signed-in browsers. Only a hash of the cookie's token is stored, so a leak signs nobody in. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<WorkspaceRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index("workspace_members_user_id_idx").on(table.userId),
  ],
);

/**
 * Null only for rows from before workspaces and rows of `npm run db:import-json`. Nobody can see
 * them until `npm run db:assign-workspace` gives them a workspace.
 */
const workspaceId = () =>
  uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" });

/** One row per template; its tree and elements are stored whole, as in the `Template` type. */
export const templates = pgTable(
  "templates",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    tree: jsonb("tree").$type<TreeNode[]>().notNull(),
    elements: jsonb("elements").$type<Element[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    /** Insertion order: breaks ties between equal timestamps (later row first). */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [
    index("templates_workspace_updated_at_idx").on(
      table.workspaceId,
      table.updatedAt.desc(),
      table.seq.desc(),
    ),
  ],
);

/**
 * The sent-emails log. `template_id` has no foreign key on purpose: entries outlive the template.
 */
export const sentEmails = pgTable(
  "sent_emails",
  {
    id: uuid("id").primaryKey(),
    workspaceId: workspaceId(),
    templateId: text("template_id").notNull(),
    templateName: text("template_name").notNull(),
    to: jsonb("to").$type<string[]>().notNull(),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    status: text("status").$type<"logged">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [
    index("sent_emails_workspace_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.seq.desc(),
    ),
  ],
);
