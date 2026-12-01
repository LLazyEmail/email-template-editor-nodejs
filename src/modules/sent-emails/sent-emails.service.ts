import { randomUUID } from "node:crypto";
import { NotFoundError } from "../../common/errors.js";
import type { SentEmail } from "../../storage/db.types.js";
import type { TemplateStore } from "../../storage/template-store.js";
import { renderTree } from "../generate/generate.service.js";
import { findTemplate } from "../templates/templates.helpers.js";
import type { SendEmailBody, SentEmailSummary } from "./sent-emails.schemas.js";

const toSummary = ({ html: _html, ...summary }: SentEmail): SentEmailSummary => summary;

/**
 * "Sending" renders the template and records it in the sent-emails log. No email is delivered:
 * there is no transport yet, so every entry has status "logged".
 */
export class SentEmailsService {
  constructor(private readonly store: TemplateStore) {}

  async send(templateId: string, { to, subject }: SendEmailBody): Promise<SentEmailSummary> {
    const entry = await this.store.update((data) => {
      const template = findTemplate(data, templateId);
      const sent: SentEmail = {
        id: randomUUID(),
        templateId,
        templateName: template.name,
        to,
        subject,
        html: renderTree(template.tree),
        status: "logged",
        createdAt: new Date().toISOString(),
      };
      data.sentEmails.push(sent);
      return sent;
    });
    return toSummary(entry);
  }

  /** Summaries (without html), newest first. */
  async list(): Promise<SentEmailSummary[]> {
    const { sentEmails } = await this.store.read();
    // Reverse first so that, with equal timestamps, the later entry comes first.
    return [...sentEmails]
      .reverse()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toSummary);
  }

  async get(id: string): Promise<SentEmail> {
    const sent = (await this.store.read()).sentEmails.find((item) => item.id === id);
    if (!sent) throw new NotFoundError(`Sent email "${id}" not found`);
    return sent;
  }
}
