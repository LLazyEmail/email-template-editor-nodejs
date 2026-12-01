import { Router } from "express";
import { validate } from "../../common/middleware/validate.js";
import { templateParamsSchema } from "../templates/templates.schemas.js";
import type { SentEmailsController } from "./sent-emails.controller.js";
import { sendEmailBodySchema, sentEmailParamsSchema } from "./sent-emails.schemas.js";

/** Mounted at /sent-emails: the log of sent emails. */
export function createSentEmailsRouter(controller: SentEmailsController): Router {
  const router = Router();
  router.get("/", controller.list);
  router.get("/:id", validate({ params: sentEmailParamsSchema }), controller.get);
  return router;
}

/** Mounted at /templates/:templateId/send. */
export function createSendRouter(controller: SentEmailsController): Router {
  const router = Router({ mergeParams: true });
  router.post(
    "/",
    validate({ params: templateParamsSchema, body: sendEmailBodySchema }),
    controller.send,
  );
  return router;
}
