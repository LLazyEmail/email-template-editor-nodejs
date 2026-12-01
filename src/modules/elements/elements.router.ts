import { Router } from "express";
import { validate } from "../../common/middleware/validate.js";
import { templateParamsSchema } from "../templates/templates.schemas.js";
import type { ElementsController } from "./elements.controller.js";
import {
  createElementBodySchema,
  elementParamsSchema,
  updateElementBodySchema,
} from "./elements.schemas.js";

/** Mounted at /templates/:templateId/elements. */
export function createElementsRouter(controller: ElementsController): Router {
  const router = Router({ mergeParams: true });
  const params = templateParamsSchema;

  router.get("/", validate({ params }), controller.list);
  router.post("/", validate({ params, body: createElementBodySchema }), controller.create);
  router.patch(
    "/:key",
    validate({ params: elementParamsSchema, body: updateElementBodySchema }),
    controller.update,
  );
  router.delete("/:key", validate({ params: elementParamsSchema }), controller.remove);

  return router;
}
