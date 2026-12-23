export interface TreeNode {
  title: string;
  key: string;
  value: string;
  children?: TreeNode[];
}

export interface Element {
  key: string;
  title: string;
  value: string;
}

export interface User {
  id: string;
  /** Lowercase. */
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
}

/** admin: also manages members and the workspace itself. member: works with the templates. */
export type WorkspaceRole = "admin" | "member";

export interface Workspace {
  id: string;
  name: string;
  createdAt: string;
}

/** A user in a workspace. */
export interface WorkspaceMember {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
}

/** One email template: its own tree and its own library of reusable elements. */
export interface Template {
  id: string;
  /** Null: not assigned to a workspace, so nobody has access (see `npm run db:assign-workspace`). */
  workspaceId: string | null;
  name: string;
  tree: TreeNode[];
  elements: Element[];
  /** ISO 8601 timestamps. */
  createdAt: string;
  updatedAt: string;
}

/** A logged "send": who it was for, the subject and a snapshot of the rendered HTML. */
export interface SentEmail {
  id: string;
  templateId: string;
  /** Template name at the time of sending; kept after the template is deleted. */
  templateName: string;
  to: string[];
  subject: string;
  html: string;
  /** Delivery is not configured yet, so every send is only logged. */
  status: "logged";
  createdAt: string;
}

/** Shape of db.json, the old file storage that `npm run db:import-json` loads into Postgres. */
export interface DbData {
  templates: Template[];
  sentEmails: SentEmail[];
}
