import { and, asc, desc, eq, gt, lte } from "drizzle-orm";
import { ConflictError, NotFoundError } from "../common/errors.js";
import type { Database } from "./database.js";
import type {
  SentEmail,
  Template,
  User,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from "./db.types.js";
import type {
  Repositories,
  SentEmailRepository,
  SentEmailSummary,
  SessionRepository,
  TemplateRepository,
  UserRepository,
  WorkspaceRepository,
  WorkspaceWithRole,
} from "./repositories.js";
import { sentEmails, sessions, templates, users, workspaceMembers, workspaces } from "./schema.js";

type TemplateRow = typeof templates.$inferSelect;

const toTemplate = (row: TemplateRow): Template => ({
  id: row.id,
  workspaceId: row.workspaceId,
  name: row.name,
  tree: row.tree,
  elements: row.elements,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const toTemplateRow = (template: Template) => ({
  id: template.id,
  workspaceId: template.workspaceId,
  name: template.name,
  tree: template.tree,
  elements: template.elements,
  createdAt: new Date(template.createdAt),
  updatedAt: new Date(template.updatedAt),
});

const templateNotFound = (id: string) => new NotFoundError(`Template "${id}" not found`);

export class PgTemplateRepository implements TemplateRepository {
  constructor(private readonly db: Database) {}

  async list(workspaceId: string): Promise<Template[]> {
    const rows = await this.db
      .select()
      .from(templates)
      .where(eq(templates.workspaceId, workspaceId))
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
      // The id, workspace and createdAt are not meant to change.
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

/** Every column of a log entry except html, workspace_id and seq. */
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

  async add(entry: SentEmail, workspaceId: string | null): Promise<void> {
    await this.db
      .insert(sentEmails)
      .values({ ...entry, workspaceId, createdAt: new Date(entry.createdAt) });
  }

  async list(workspaceId: string): Promise<SentEmailSummary[]> {
    const rows = await this.db
      .select(summaryColumns)
      .from(sentEmails)
      .where(eq(sentEmails.workspaceId, workspaceId))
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

const toUser = (row: typeof users.$inferSelect): User => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

export class PgUserRepository implements UserRepository {
  constructor(private readonly db: Database) {}

  async create(user: User): Promise<void> {
    // The unique constraint decides, so two simultaneous sign-ups cannot both succeed.
    const inserted = await this.db
      .insert(users)
      .values({ ...user, createdAt: new Date(user.createdAt) })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    if (inserted.length === 0) throw new ConflictError("An account with this email already exists");
  }

  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.email, email));
    return row ? toUser(row) : null;
  }

  async setPasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, userId));
  }
}

export class PgSessionRepository implements SessionRepository {
  constructor(private readonly db: Database) {}

  async create(session: { tokenHash: string; userId: string; expiresAt: Date }): Promise<void> {
    await this.db.insert(sessions).values({ ...session, createdAt: new Date() });
  }

  async findUser(tokenHash: string): Promise<User | null> {
    const [row] = await this.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())));
    return row ? toUser(row.user) : null;
  }

  async delete(tokenHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async deleteAllOfUser(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async deleteExpired(): Promise<void> {
    await this.db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
  }
}

export class PgWorkspaceRepository implements WorkspaceRepository {
  constructor(private readonly db: Database) {}

  async create(workspace: Workspace, adminId: string): Promise<void> {
    const createdAt = new Date(workspace.createdAt);
    await this.db.transaction(async (tx) => {
      await tx.insert(workspaces).values({ ...workspace, createdAt });
      await tx
        .insert(workspaceMembers)
        .values({ workspaceId: workspace.id, userId: adminId, role: "admin", createdAt });
    });
  }

  async listOfUser(userId: string): Promise<WorkspaceWithRole[]> {
    const rows = await this.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        role: workspaceMembers.role,
        createdAt: workspaces.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(asc(workspaceMembers.createdAt), asc(workspaces.id));
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  async rename(id: string, name: string): Promise<void> {
    await this.db.update(workspaces).set({ name }).where(eq(workspaces.id, id));
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(workspaces).where(eq(workspaces.id, id));
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const rows = await this.db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      // "admin" sorts before "member".
      .orderBy(asc(workspaceMembers.role), asc(workspaceMembers.createdAt), asc(users.email));
    return rows.map((row) => ({ ...row, joinedAt: row.joinedAt.toISOString() }));
  }

  async addMember(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
    const inserted = await this.db
      .insert(workspaceMembers)
      .values({ workspaceId, userId, role, createdAt: new Date() })
      .onConflictDoNothing()
      .returning({ userId: workspaceMembers.userId });
    if (inserted.length === 0) {
      throw new ConflictError("This person is already a member of the workspace");
    }
  }

  async removeMember(workspaceId: string, userId: string): Promise<void> {
    await this.db
      .delete(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      );
  }

  async roleIn(workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
    const [row] = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      );
    return row?.role ?? null;
  }

  async roleForTemplate(templateId: string, userId: string): Promise<WorkspaceRole | null> {
    // A template without a workspace (null) joins no membership, so nobody has access.
    const [row] = await this.db
      .select({ role: workspaceMembers.role })
      .from(templates)
      .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, templates.workspaceId))
      .where(and(eq(templates.id, templateId), eq(workspaceMembers.userId, userId)));
    return row?.role ?? null;
  }

  async roleForSentEmail(sentEmailId: string, userId: string): Promise<WorkspaceRole | null> {
    if (!UUID_PATTERN.test(sentEmailId)) return null;
    const [row] = await this.db
      .select({ role: workspaceMembers.role })
      .from(sentEmails)
      .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, sentEmails.workspaceId))
      .where(and(eq(sentEmails.id, sentEmailId), eq(workspaceMembers.userId, userId)));
    return row?.role ?? null;
  }
}

export function createPgRepositories(db: Database) {
  return {
    templates: new PgTemplateRepository(db),
    sentEmails: new PgSentEmailRepository(db),
    users: new PgUserRepository(db),
    sessions: new PgSessionRepository(db),
    workspaces: new PgWorkspaceRepository(db),
  } satisfies Repositories;
}
