import type {
  SentEmail,
  Template,
  User,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from "./db.types.js";

/**
 * Persistence ports. Services depend on these interfaces only; `pg-repositories.ts` implements
 * them on Postgres. Each call reads or writes one aggregate (a template, a log entry), never the
 * whole database.
 */
export interface TemplateRepository {
  /** A workspace's templates, last changed first (later-created first on equal timestamps). */
  list(workspaceId: string): Promise<Template[]>;
  /** The template with `id`, or NotFoundError. */
  get(id: string): Promise<Template>;
  create(template: Template): Promise<void>;
  /**
   * Loads the template, runs `mutate` on it and saves the result in one transaction.
   * The row is locked meanwhile, so concurrent updates of one template never lose writes.
   * The value returned by `mutate` is passed through. If `mutate` throws, nothing is written.
   * NotFoundError if there is no such template.
   */
  update<T>(id: string, mutate: (template: Template) => T | Promise<T>): Promise<T>;
  /** NotFoundError if there is no such template. */
  delete(id: string): Promise<void>;
}

/** A sent-email log entry without its HTML snapshot. */
export type SentEmailSummary = Omit<SentEmail, "html">;

export interface SentEmailRepository {
  /** `workspaceId` is the template's workspace. */
  add(entry: SentEmail, workspaceId: string | null): Promise<void>;
  /** A workspace's entries without html, newest first (later entry first on equal timestamps). */
  list(workspaceId: string): Promise<SentEmailSummary[]>;
  /** The entry with its html, or NotFoundError. */
  get(id: string): Promise<SentEmail>;
}

export interface UserRepository {
  /** ConflictError if the email is taken. */
  create(user: User): Promise<void>;
  /** `email` must be lowercase. */
  findByEmail(email: string): Promise<User | null>;
  setPasswordHash(userId: string, passwordHash: string): Promise<void>;
}

export interface SessionRepository {
  create(session: { tokenHash: string; userId: string; expiresAt: Date }): Promise<void>;
  /** The session's user, or null when there is no such session or it has expired. */
  findUser(tokenHash: string): Promise<User | null>;
  delete(tokenHash: string): Promise<void>;
  deleteAllOfUser(userId: string): Promise<void>;
  deleteExpired(): Promise<void>;
}

/** A workspace as one of its members sees it. */
export type WorkspaceWithRole = Workspace & { role: WorkspaceRole };

export interface WorkspaceRepository {
  /** Creates the workspace with its first member, the admin. */
  create(workspace: Workspace, adminId: string): Promise<void>;
  /** The user's workspaces, oldest membership first. */
  listOfUser(userId: string): Promise<WorkspaceWithRole[]>;
  rename(id: string, name: string): Promise<void>;
  /** Also deletes its templates, sent emails and memberships. */
  delete(id: string): Promise<void>;

  /** Admin first, then in the order they joined. */
  listMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  /** ConflictError if the user is already a member. */
  addMember(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void>;
  removeMember(workspaceId: string, userId: string): Promise<void>;

  /** The user's role, or null: not a member, or no such workspace. */
  roleIn(workspaceId: string, userId: string): Promise<WorkspaceRole | null>;
  /** The user's role in the template's workspace, or null: no access, or no such template. */
  roleForTemplate(templateId: string, userId: string): Promise<WorkspaceRole | null>;
  /** The user's role in the sent email's workspace, or null: no access, or no such entry. */
  roleForSentEmail(sentEmailId: string, userId: string): Promise<WorkspaceRole | null>;
}

/** Everything the app stores, passed to createApp(). */
export interface Repositories {
  templates: TemplateRepository;
  sentEmails: SentEmailRepository;
  users: UserRepository;
  sessions: SessionRepository;
  workspaces: WorkspaceRepository;
}
