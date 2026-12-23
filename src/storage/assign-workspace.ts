import { and, count, eq, isNull } from "drizzle-orm";
import { NotFoundError } from "../common/errors.js";
import type { Database } from "./database.js";
import { sentEmails, templates, users, workspaceMembers, workspaces } from "./schema.js";

/**
 * Gives templates and sent emails without a workspace (from before workspaces, or imported from a
 * db.json) to one workspace. Used by `npm run db:assign-workspace`.
 */

export interface UnassignedCounts {
  templates: number;
  sentEmails: number;
}

export async function countUnassigned(db: Database): Promise<UnassignedCounts> {
  const [t] = await db.select({ n: count() }).from(templates).where(isNull(templates.workspaceId));
  const [s] = await db
    .select({ n: count() })
    .from(sentEmails)
    .where(isNull(sentEmails.workspaceId));
  return { templates: t?.n ?? 0, sentEmails: s?.n ?? 0 };
}

/** Every workspace with its admin, to choose from. */
export async function listWorkspaces(
  db: Database,
): Promise<{ id: string; name: string; adminEmail: string }[]> {
  return db
    .select({ id: workspaces.id, name: workspaces.name, adminEmail: users.email })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.role, "admin")),
    )
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .orderBy(workspaces.createdAt);
}

/** Returns how many rows were moved. Rows that already have a workspace are left alone. */
export async function assignWorkspace(
  db: Database,
  workspaceId: string,
): Promise<UnassignedCounts> {
  return db.transaction(async (tx) => {
    // Compared as a string: the argument may not be a UUID, which Postgres would reject.
    const all = await tx.select({ id: workspaces.id }).from(workspaces);
    if (!all.some(({ id }) => id === workspaceId)) {
      throw new NotFoundError(`Workspace "${workspaceId}" not found`);
    }
    const movedTemplates = await tx
      .update(templates)
      .set({ workspaceId })
      .where(isNull(templates.workspaceId))
      .returning({ id: templates.id });
    const movedSentEmails = await tx
      .update(sentEmails)
      .set({ workspaceId })
      .where(isNull(sentEmails.workspaceId))
      .returning({ id: sentEmails.id });
    return { templates: movedTemplates.length, sentEmails: movedSentEmails.length };
  });
}
