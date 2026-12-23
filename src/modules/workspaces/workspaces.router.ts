import { Router, type RequestHandler } from "express";
import { limitRate } from "../../common/middleware/rate-limit.js";
import { validate } from "../../common/middleware/validate.js";
import { currentUser } from "../auth/session.js";
import type { WorkspacesController } from "./workspaces.controller.js";
import {
  addMemberBodySchema,
  createWorkspaceBodySchema,
  memberParamsSchema,
  updateWorkspaceBodySchema,
  workspaceParamsSchema,
} from "./workspaces.schemas.js";

/**
 * Mounted at /workspaces. routes.ts checks membership for everything under /:workspaceId;
 * `requireAdmin` is added here to the routes that need more.
 */
export function createWorkspacesRouter(
  controller: WorkspacesController,
  requireAdmin: RequestHandler,
): Router {
  const router = Router();
  const params = validate({ params: workspaceParamsSchema });

  router.get("/", controller.list);
  router.post("/", validate({ body: createWorkspaceBodySchema }), controller.create);
  router.patch(
    "/:workspaceId",
    params,
    requireAdmin,
    validate({ body: updateWorkspaceBodySchema }),
    controller.rename,
  );
  router.delete("/:workspaceId", params, requireAdmin, controller.remove);

  router.get("/:workspaceId/members", params, controller.listMembers);
  router.post(
    "/:workspaceId/members",
    params,
    requireAdmin,
    // The answer tells whether an email has an account; the limit stops trying out long lists.
    limitRate({ windowMs: 15 * 60_000, limit: 30, key: (req) => currentUser(req).id }),
    validate({ body: addMemberBodySchema }),
    controller.addMember,
  );
  router.delete(
    "/:workspaceId/members/:userId",
    validate({ params: memberParamsSchema }),
    controller.removeMember,
  );

  return router;
}
