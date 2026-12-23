import type { RequestHandler } from "express";
import { ForbiddenError, NotFoundError } from "../../common/errors.js";
import type { WorkspaceRepository } from "../../storage/repositories.js";
import { currentUser } from "../auth/session.js";

/**
 * Authorization: middleware for routes behind `requireUser`, after their params are validated.
 * To someone outside the workspace everything in it answers 404, exactly as if it did not exist.
 * Roles are read from the database on every request, so removing a member works at once.
 */

const param = (value: string | string[] | undefined): string => String(value);

export function requireWorkspaceRole(
  workspaces: WorkspaceRepository,
  required: "member" | "admin",
): RequestHandler {
  return async (req, _res, next) => {
    const id = param(req.params.workspaceId);
    const role = await workspaces.roleIn(id, currentUser(req).id);
    if (role === null) throw new NotFoundError(`Workspace "${id}" not found`);
    if (required === "admin" && role !== "admin") {
      throw new ForbiddenError("Only an admin of the workspace can do this");
    }
    next();
  };
}

export function requireTemplateAccess(workspaces: WorkspaceRepository): RequestHandler {
  return async (req, _res, next) => {
    const id = param(req.params.templateId);
    const role = await workspaces.roleForTemplate(id, currentUser(req).id);
    // The same message as for a template that does not exist.
    if (role === null) throw new NotFoundError(`Template "${id}" not found`);
    next();
  };
}

export function requireSentEmailAccess(workspaces: WorkspaceRepository): RequestHandler {
  return async (req, _res, next) => {
    const id = param(req.params.id);
    const role = await workspaces.roleForSentEmail(id, currentUser(req).id);
    if (role === null) throw new NotFoundError(`Sent email "${id}" not found`);
    next();
  };
}
