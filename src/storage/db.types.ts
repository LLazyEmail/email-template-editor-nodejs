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

/** One email template: its own tree and its own library of reusable elements. */
export interface Template {
  id: string;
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

/** On-disk shape of db.json. */
export interface DbData {
  templates: Template[];
  sentEmails: SentEmail[];
}

export function createEmptyDb(): DbData {
  return { templates: [], sentEmails: [] };
}
