import { Router } from "express";
import { ElementsController } from "./modules/elements/elements.controller.js";
import { createElementsRouter } from "./modules/elements/elements.router.js";
import { ElementsService } from "./modules/elements/elements.service.js";
import { GenerateController } from "./modules/generate/generate.controller.js";
import { createGenerateRouter } from "./modules/generate/generate.router.js";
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
import type { TemplateStore } from "./storage/template-store.js";

export interface RouteDeps {
  store: TemplateStore;
  publicDir: string;
}

/** Composition root for the feature modules: wires store → services → controllers → routers. */
export function createRoutes({ store, publicDir }: RouteDeps): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  const openApiDocument = buildOpenApiDocument();
  router.get("/openapi.json", (_req, res) => {
    res.json(openApiDocument);
  });

  const sentEmails = new SentEmailsController(new SentEmailsService(store));

  router.use(
    "/templates",
    createTemplatesRouter(new TemplatesController(new TemplatesService(store, publicDir))),
  );
  // Template-scoped routers use mergeParams and validate :templateId themselves.
  router.use(
    "/templates/:templateId/tree",
    createTreeRouter(new TreeController(new TreeService(store))),
  );
  router.use(
    "/templates/:templateId/elements",
    createElementsRouter(new ElementsController(new ElementsService(store))),
  );
  router.use(
    "/templates/:templateId/generate",
    createGenerateRouter(new GenerateController(new GenerateService(store, publicDir))),
  );
  router.use("/templates/:templateId/send", createSendRouter(sentEmails));
  router.use("/sent-emails", createSentEmailsRouter(sentEmails));

  return router;
}
