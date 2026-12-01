import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { Template } from "../../storage/db.types.js";
import type { TemplateStore } from "../../storage/template-store.js";
import { generatedFilePath } from "../generate/generate.service.js";
import { findTemplate, toSummary, touch } from "./templates.helpers.js";
import type { TemplateSummary } from "./templates.schemas.js";

export class TemplatesService {
  constructor(
    private readonly store: TemplateStore,
    private readonly publicDir: string,
  ) {}

  /** Summaries (no tree or elements), most recently changed first. */
  async list(): Promise<TemplateSummary[]> {
    const { templates } = await this.store.read();
    // Reverse first so that, with equal timestamps, the later-created template comes first.
    return [...templates]
      .reverse()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(toSummary);
  }

  async create(name: string): Promise<TemplateSummary> {
    const now = new Date().toISOString();
    const template: Template = {
      id: randomUUID(),
      name,
      tree: [],
      elements: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.store.update((data) => {
      data.templates.push(template);
    });
    return toSummary(template);
  }

  async get(id: string): Promise<TemplateSummary> {
    return toSummary(findTemplate(await this.store.read(), id));
  }

  async rename(id: string, name: string): Promise<void> {
    await this.store.update((data) => {
      const template = findTemplate(data, id);
      template.name = name;
      touch(template);
    });
  }

  /** Deletes the template and its generated HTML file. Sent-email log entries are kept. */
  async delete(id: string): Promise<void> {
    await this.store.update((data) => {
      const template = findTemplate(data, id);
      data.templates.splice(data.templates.indexOf(template), 1);
    });
    await rm(generatedFilePath(this.publicDir, id), { force: true });
  }
}
