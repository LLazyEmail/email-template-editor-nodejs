import { parseCookie } from "cookie";
import type { CookieOptions, Request, RequestHandler } from "express";
import { UnauthorizedError } from "../../common/errors.js";
import type { User } from "../../storage/db.types.js";
import type { AuthService } from "./auth.service.js";

export const SESSION_COOKIE = "session";

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
  }
}

/** HttpOnly: scripts cannot read the cookie. Lax: other sites cannot send changes with it. */
export const sessionCookieOptions = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: "lax",
  secure,
  path: "/",
});

export function sessionToken(req: Request): string | undefined {
  return parseCookie(req.get("Cookie") ?? "")[SESSION_COOKIE] || undefined;
}

/** Lets only signed-in users through and sets `req.user`. */
export function requireUser(auth: AuthService): RequestHandler {
  return async (req, _res, next) => {
    const token = sessionToken(req);
    const user = token ? await auth.userOf(token) : null;
    if (!user) throw new UnauthorizedError();
    req.user = user;
    next();
  };
}

/** The signed-in user; only for routes behind `requireUser`. */
export function currentUser(req: Pick<Request, "user">): User {
  if (!req.user) throw new Error("currentUser() needs requireUser() on the route");
  return req.user;
}
