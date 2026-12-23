import { Router, type RequestHandler } from "express";
import { limitRate } from "../../common/middleware/rate-limit.js";
import { validate } from "../../common/middleware/validate.js";
import type { AuthController } from "./auth.controller.js";
import { loginBodySchema, registerBodySchema } from "./auth.schemas.js";

const MINUTE = 60_000;

/** Mounted at /auth. The only routes besides /health, /openapi.json and /generated without a session. */
export function createAuthRouter(controller: AuthController, requireUser: RequestHandler): Router {
  const router = Router();

  router.post(
    "/register",
    limitRate({ windowMs: 60 * MINUTE, limit: 20 }),
    validate({ body: registerBodySchema }),
    controller.register,
  );
  router.post(
    "/login",
    limitRate({ windowMs: 15 * MINUTE, limit: 20, failuresOnly: true }),
    validate({ body: loginBodySchema }),
    controller.login,
  );
  router.post("/logout", controller.logout);
  router.get("/me", requireUser, controller.me);

  return router;
}
