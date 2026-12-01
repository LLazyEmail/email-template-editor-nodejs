import { Router } from "express";
import { validate } from "../../common/middleware/validate.js";
import type { TemplatesController } from "./templates.controller.js";
import {
  createTemplateBodySchema,
  templateParamsSchema,
  updateTemplateBodySchema,
} from "./templates.schemas.js";

export function createTemplatesRouter(controller: TemplatesController): Router {
  const router = Router();

  router.get("/", controller.list);
  router.post("/", validate({ body: createTemplateBodySchema }), controller.create);
  router.get("/:templateId", validate({ params: templateParamsSchema }), controller.get);
  router.patch(
    "/:templateId",
    validate({ params: templateParamsSchema, body: updateTemplateBodySchema }),
    controller.rename,
  );
  router.delete("/:templateId", validate({ params: templateParamsSchema }), controller.remove);

  return router;
}
