import { Router } from "express";
import { validate } from "./common/middleware/validate.js";
import type { AppConfig } from "./config/env.js";
import { AuthController } from "./modules/auth/auth.controller.js";
import { createAuthRouter } from "./modules/auth/auth.router.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { requireUser, sessionCookieOptions } from "./modules/auth/session.js";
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
  createWorkspaceSentEmailsRouter,
} from "./modules/sent-emails/sent-emails.router.js";
import { sentEmailParamsSchema } from "./modules/sent-emails/sent-emails.schemas.js";
import { SentEmailsService } from "./modules/sent-emails/sent-emails.service.js";
import { TemplatesController } from "./modules/templates/templates.controller.js";
import {
  createTemplatesRouter,
  createWorkspaceTemplatesRouter,
} from "./modules/templates/templates.router.js";
import { templateParamsSchema } from "./modules/templates/templates.schemas.js";
import { TemplatesService } from "./modules/templates/templates.service.js";
import { TreeController } from "./modules/tree/tree.controller.js";
import { createTreeRouter } from "./modules/tree/tree.router.js";
import { TreeService } from "./modules/tree/tree.service.js";
import {
  requireSentEmailAccess,
  requireTemplateAccess,
  requireWorkspaceRole,
} from "./modules/workspaces/access.js";
import { WorkspacesController } from "./modules/workspaces/workspaces.controller.js";
import { createWorkspacesRouter } from "./modules/workspaces/workspaces.router.js";
import { workspaceParamsSchema } from "./modules/workspaces/workspaces.schemas.js";
import { WorkspacesService } from "./modules/workspaces/workspaces.service.js";
import { buildOpenApiDocument } from "./openapi.js";
import type { Repositories } from "./storage/repositories.js";

export interface RouteDeps extends Repositories {
  config: Pick<AppConfig, "registrationEnabled" | "cookieSecure">;
}

/** Composition root for the feature modules: wires repositories → services → controllers → routers. */
export function createRoutes(deps: RouteDeps): Router {
  const { config, templates, sentEmails, users, sessions, workspaces } = deps;
  const router = Router();

  const auth = new AuthService(users, sessions, config);
  const signedIn = requireUser(auth);
  const sent = new SentEmailsController(new SentEmailsService(templates, sentEmails));
  const generate = new GenerateController(new GenerateService(templates));
  const template = new TemplatesController(new TemplatesService(templates));

  // Public routes. Everything mounted after `router.use(signedIn)` needs a session.
  router.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  const openApiDocument = buildOpenApiDocument();
  router.get("/openapi.json", (_req, res) => {
    res.json(openApiDocument);
  });
  router.use(
    "/auth",
    createAuthRouter(new AuthController(auth, sessionCookieOptions(config.cookieSecure)), signedIn),
  );
  router.use("/generated", createGeneratedRouter(generate));

  router.use(signedIn);

  // Access checks for everything under a workspace, a template and a sent email.
  router.use(
    "/workspaces/:workspaceId",
    validate({ params: workspaceParamsSchema }),
    requireWorkspaceRole(workspaces, "member"),
  );
  router.use(
    "/templates/:templateId",
    validate({ params: templateParamsSchema }),
    requireTemplateAccess(workspaces),
  );
  router.use(
    "/sent-emails/:id",
    validate({ params: sentEmailParamsSchema }),
    requireSentEmailAccess(workspaces),
  );

  router.use(
    "/workspaces",
    createWorkspacesRouter(
      new WorkspacesController(new WorkspacesService(workspaces, users)),
      requireWorkspaceRole(workspaces, "admin"),
    ),
  );
  router.use("/workspaces/:workspaceId/templates", createWorkspaceTemplatesRouter(template));
  router.use("/workspaces/:workspaceId/sent-emails", createWorkspaceSentEmailsRouter(sent));

  router.use("/templates", createTemplatesRouter(template));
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

  return router;
}
