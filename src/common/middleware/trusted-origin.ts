import type { RequestHandler } from "express";
import { ForbiddenError } from "../errors.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Refuses changes sent by pages of other origins (CSRF): browsers add the Origin header to them,
 * and the session cookie may come along. Clients that are not browsers send no Origin.
 */
export function trustedOrigin(allowed: string[]): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get("Origin");
    if (origin !== undefined && !SAFE_METHODS.has(req.method) && !allowed.includes(origin)) {
      next(new ForbiddenError(`Origin ${origin} is not allowed`, "ORIGIN_NOT_ALLOWED"));
      return;
    }
    next();
  };
}
