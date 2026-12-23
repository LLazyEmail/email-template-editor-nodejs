import type { Request, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { AppError } from "../errors.js";

interface RateLimitOptions {
  windowMs: number;
  limit: number;
  /** Count only requests that end in an error, e.g. wrong passwords. */
  failuresOnly?: boolean;
  /** What to count by; the client's IP address by default. */
  key?: (req: Request) => string;
}

/** Counts in memory, so with several API instances each one has its own count. */
export function limitRate({
  windowMs,
  limit,
  failuresOnly,
  key,
}: RateLimitOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: failuresOnly ?? false,
    ...(key ? { keyGenerator: key } : {}),
    handler: (_req, _res, next) => {
      next(new AppError(429, "TOO_MANY_REQUESTS", "Too many attempts. Try again later."));
    },
  });
}
