import type { Template } from "../../storage/db.types.js";
import type { TemplateSummary } from "./templates.schemas.js";

/** Marks the template as changed; call from every mutation of its name, tree or elements. */
export function touch(template: Template): void {
  template.updatedAt = new Date().toISOString();
}

export function toSummary(template: Template): TemplateSummary {
  const { id, workspaceId, name, createdAt, updatedAt } = template;
  // Access checks let nobody reach a template without a workspace.
  if (workspaceId === null) throw new Error(`Template "${id}" has no workspace`);
  return { id, workspaceId, name, createdAt, updatedAt };
}
