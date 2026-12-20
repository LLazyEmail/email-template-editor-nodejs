import { Router } from "express";
import { ElementsController } from "./modules/elements/elements.controller.js";
import { createElementsRouter } from "./modules/elements/elements.router.js";
import { ElementsService } from "./modules/elements/elements.service.js";
import { GenerateController } from "./modules/generate/generate.controller.js";
import { createGenerateRouter, createGeneratedRouter } from "./modules/generate/generate.router.js";
import { GenerateService } from "./modules/generate/generate.service.js";
import { SentEmailsController } from "./modules/sent-emails/sent-emails.controller.js";
import {
  createSendRouter,
  createSentEmailsRouter,
} from "./modules/sent-emails/sent-emails.router.js";
import { SentEmailsService } from "./modules/sent-emails/sent-emails.service.js";
import { TemplatesController } from "./modules/templates/templates.controller.js";
import { createTemplatesRouter } from "./modules/templates/templates.router.js";
import { TemplatesService } from "./modules/templates/templates.service.js";
import { TreeController } from "./modules/tree/tree.controller.js";
import { createTreeRouter } from "./modules/tree/tree.router.js";
import { TreeService } from "./modules/tree/tree.service.js";
import { buildOpenApiDocument } from "./openapi.js";
import type { SentEmailRepository, TemplateRepository } from "./storage/repositories.js";

export interface RouteDeps {
  templates: TemplateRepository;
  sentEmails: SentEmailRepository;
}

/** Composition root for the feature modules: wires repositories → services → controllers → routers. */
export function createRoutes({ templates, sentEmails }: RouteDeps): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  const openApiDocument = buildOpenApiDocument();
  router.get("/openapi.json", (_req, res) => {
    res.json(openApiDocument);
  });

  const sent = new SentEmailsController(new SentEmailsService(templates, sentEmails));
  const generate = new GenerateController(new GenerateService(templates));

  router.use(
    "/templates",
    createTemplatesRouter(new TemplatesController(new TemplatesService(templates))),
  );
  // Template-scoped routers use mergeParams and validate :templateId themselves.
  router.use(
    "/templates/:templateId/tree",
    createTreeRouter(new TreeController(new TreeService(templates))),
  );
  router.use(
    "/templates/:templateId/elements",
    createElementsRouter(new ElementsController(new ElementsService(templates))),
  );
  router.use("/templates/:templateId/generate", createGenerateRouter(generate));
  router.use("/templates/:templateId/send", createSendRouter(sent));
  router.use("/sent-emails", createSentEmailsRouter(sent));
  router.use("/generated", createGeneratedRouter(generate));

  return router;
}
