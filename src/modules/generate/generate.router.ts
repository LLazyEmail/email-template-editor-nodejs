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
