import { randomUUID } from "node:crypto";
import type { Template } from "../../storage/db.types.js";
import type { TemplateRepository } from "../../storage/repositories.js";
import { toSummary, touch } from "./templates.helpers.js";
import type { TemplateSummary } from "./templates.schemas.js";

export class TemplatesService {
  constructor(private readonly templates: TemplateRepository) {}

  /** Summaries (no tree or elements), most recently changed first. */
  async list(workspaceId: string): Promise<TemplateSummary[]> {
    return (await this.templates.list(workspaceId)).map(toSummary);
  }

  async create(workspaceId: string, name: string): Promise<TemplateSummary> {
    const now = new Date().toISOString();
    const template: Template = {
      id: randomUUID(),
      workspaceId,
      name,
      tree: [],
      elements: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.templates.create(template);
    return toSummary(template);
  }

  async get(id: string): Promise<TemplateSummary> {
    return toSummary(await this.templates.get(id));
  }

  async rename(id: string, name: string): Promise<void> {
    await this.templates.update(id, (template) => {
      template.name = name;
      touch(template);
    });
  }

  /** Deletes the template. Sent-email log entries are kept. */
  async delete(id: string): Promise<void> {
    await this.templates.delete(id);
  }
}
