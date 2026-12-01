import { Router } from "express";
import { validate } from "../../common/middleware/validate.js";
import { templateParamsSchema } from "../templates/templates.schemas.js";
import type { TreeController } from "./tree.controller.js";
import {
  addNodeBodySchema,
  nodeParamsSchema,
  saveTreeBodySchema,
  updateNodeBodySchema,
} from "./tree.schemas.js";

/** Mounted at /templates/:templateId/tree. */
export function createTreeRouter(controller: TreeController): Router {
  const router = Router({ mergeParams: true });
  const params = templateParamsSchema;

  router.get("/", validate({ params }), controller.getTree);
  router.put("/", validate({ params, body: saveTreeBodySchema }), controller.replaceTree);
  router.post("/nodes", validate({ params, body: addNodeBodySchema }), controller.addNode);
  router.patch(
    "/nodes/:key",
    validate({ params: nodeParamsSchema, body: updateNodeBodySchema }),
    controller.updateNode,
  );
  router.delete("/nodes/:key", validate({ params: nodeParamsSchema }), controller.deleteNode);

  return router;
}
