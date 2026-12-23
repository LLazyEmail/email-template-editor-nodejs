import type { CookieOptions, Request, Response } from "express";
import type { LoginBody, RegisterBody } from "./auth.schemas.js";
import { toPublicUser, type AuthService, type SignedIn } from "./auth.service.js";
import { SESSION_COOKIE, currentUser, sessionToken } from "./session.js";

export class AuthController {
  constructor(
    private readonly service: AuthService,
    private readonly cookieOptions: CookieOptions,
  ) {}

  register = async (req: Request, res: Response): Promise<void> => {
    this.respond(res.status(201), await this.service.register(req.body as RegisterBody));
  };

  login = async (req: Request, res: Response): Promise<void> => {
    this.respond(res, await this.service.login(req.body as LoginBody));
  };

  /** Works without a session too, so signing out twice is not an error. */
  logout = async (req: Request, res: Response): Promise<void> => {
    const token = sessionToken(req);
    if (token) await this.service.logout(token);
    res.clearCookie(SESSION_COOKIE, this.cookieOptions).status(204).end();
  };

  me = (req: Request, res: Response): void => {
    res.json(toPublicUser(currentUser(req)));
  };

  private respond(res: Response, { user, token, expiresAt }: SignedIn): void {
    res.cookie(SESSION_COOKIE, token, { ...this.cookieOptions, expires: expiresAt }).json(user);
  }
}
