import { NotFoundError } from "../../common/errors.js";
import type { DbData, Template } from "../../storage/db.types.js";
import type { TemplateSummary } from "./templates.schemas.js";

/** Returns the template with `id`, or throws NOT_FOUND. Shared by every template-scoped module. */
export function findTemplate(data: DbData, id: string): Template {
  const template = data.templates.find((item) => item.id === id);
  if (!template) throw new NotFoundError(`Template "${id}" not found`);
  return template;
}

/** Marks the template as changed; call from every mutation of its name, tree or elements. */
export function touch(template: Template): void {
  template.updatedAt = new Date().toISOString();
}

export function toSummary({ id, name, createdAt, updatedAt }: Template): TemplateSummary {
  return { id, name, createdAt, updatedAt };
}
