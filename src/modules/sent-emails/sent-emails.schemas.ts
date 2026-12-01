import { z } from "zod";
import { timestampSchema } from "../templates/templates.schemas.js";

export const sendEmailBodySchema = z.object({
  to: z
    .array(z.email("Invalid email address"))
    .min(1, "At least one recipient is required")
    .max(50, "At most 50 recipients"),
  subject: z.string().trim().min(1, "subject must not be empty").max(300),
});

export const sentEmailParamsSchema = z.object({
  id: z.string().trim().min(1, "id must not be empty"),
});

export const sentEmailSummarySchema = z.object({
  id: z.string(),
  templateId: z.string(),
  templateName: z.string().describe("Template name at the time of sending"),
  to: z.array(z.string()),
  subject: z.string(),
  status: z.literal("logged").describe("Delivery is not configured yet; sends are only logged"),
  createdAt: timestampSchema,
});

export const sentEmailSchema = sentEmailSummarySchema.extend({
  html: z.string().describe("Snapshot of the rendered template"),
});

export type SendEmailBody = z.infer<typeof sendEmailBodySchema>;
export type SentEmailParams = z.infer<typeof sentEmailParamsSchema>;
export type SentEmailSummary = z.infer<typeof sentEmailSummarySchema>;
