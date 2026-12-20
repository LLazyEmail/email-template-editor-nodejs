import { Router } from "express";
import { validate } from "../../common/middleware/validate.js";
import { templateParamsSchema } from "../templates/templates.schemas.js";
import type { GenerateController } from "./generate.controller.js";

/** Mounted at /templates/:templateId/generate. */
export function createGenerateRouter(controller: GenerateController): Router {
  const router = Router({ mergeParams: true });
  router.post("/", validate({ params: templateParamsSchema }), controller.generate);
  return router;
}

/** Mounted at /generated: the link that `generate` returns. */
export function createGeneratedRouter(controller: GenerateController): Router {
  const router = Router();
  router.get("/:templateId.html", validate({ params: templateParamsSchema }), controller.show);
  return router;
}
