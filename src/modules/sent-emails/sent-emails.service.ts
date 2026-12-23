import { randomUUID } from "node:crypto";
import type { SentEmail } from "../../storage/db.types.js";
import type { SentEmailRepository, TemplateRepository } from "../../storage/repositories.js";
import { renderTree } from "../generate/generate.service.js";
import type { SendEmailBody, SentEmailSummary } from "./sent-emails.schemas.js";

/**
 * "Sending" renders the template and records it in the sent-emails log. No email is delivered:
 * there is no transport yet, so every entry has status "logged".
 */
export class SentEmailsService {
  constructor(
    private readonly templates: TemplateRepository,
    private readonly sentEmails: SentEmailRepository,
  ) {}

  async send(templateId: string, { to, subject }: SendEmailBody): Promise<SentEmailSummary> {
    const template = await this.templates.get(templateId);
    const html = renderTree(template.tree);
    const summary: SentEmailSummary = {
      id: randomUUID(),
      templateId,
      templateName: template.name,
      to,
      subject,
      status: "logged",
      createdAt: new Date().toISOString(),
    };
    const entry: SentEmail = { ...summary, html };
    await this.sentEmails.add(entry, template.workspaceId);
    return summary;
  }

  /** Summaries (without html), newest first. */
  async list(workspaceId: string): Promise<SentEmailSummary[]> {
    return this.sentEmails.list(workspaceId);
  }

  async get(id: string): Promise<SentEmail> {
    return this.sentEmails.get(id);
  }
}
