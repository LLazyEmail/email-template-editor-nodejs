import type { Template } from "../../storage/db.types.js";
import type { TemplateSummary } from "./templates.schemas.js";

/** Marks the template as changed; call from every mutation of its name, tree or elements. */
export function touch(template: Template): void {
  template.updatedAt = new Date().toISOString();
}

export function toSummary({ id, name, createdAt, updatedAt }: Template): TemplateSummary {
  return { id, name, createdAt, updatedAt };
}
