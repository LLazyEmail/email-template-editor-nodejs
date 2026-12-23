import { Router } from "express";
import { validate } from "../../common/middleware/validate.js";
import type { TemplatesController } from "./templates.controller.js";
import {
  createTemplateBodySchema,
  templateParamsSchema,
  updateTemplateBodySchema,
} from "./templates.schemas.js";

/** Mounted at /workspaces/:workspaceId/templates, behind the workspace access check. */
export function createWorkspaceTemplatesRouter(controller: TemplatesController): Router {
  const router = Router({ mergeParams: true });
  router.get("/", controller.list);
  router.post("/", validate({ body: createTemplateBodySchema }), controller.create);
  return router;
}

/** Mounted at /templates, behind the template access check. */
export function createTemplatesRouter(controller: TemplatesController): Router {
  const router = Router();

  router.get("/:templateId", validate({ params: templateParamsSchema }), controller.get);
  router.patch(
    "/:templateId",
    validate({ params: templateParamsSchema, body: updateTemplateBodySchema }),
    controller.rename,
  );
  router.delete("/:templateId", validate({ params: templateParamsSchema }), controller.remove);

  return router;
}
