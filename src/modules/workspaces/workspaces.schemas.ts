import { z } from "zod";
import { emailSchema } from "../auth/auth.schemas.js";
import { timestampSchema } from "../templates/templates.schemas.js";

export const workspaceParamsSchema = z.object({
  workspaceId: z.uuid("workspaceId must be a UUID"),
});

export const memberParamsSchema = workspaceParamsSchema.extend({
  userId: z.uuid("userId must be a UUID"),
});

const workspaceNameSchema = z.string().trim().min(1, "name must not be empty").max(100);

export const createWorkspaceBodySchema = z.object({ name: workspaceNameSchema });
export const updateWorkspaceBodySchema = z.object({ name: workspaceNameSchema });
export const addMemberBodySchema = z.object({ email: emailSchema });

const roleSchema = z
  .enum(["admin", "member"])
  .describe("admin: also manages members and the workspace. member: works with the templates");

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: roleSchema,
  createdAt: timestampSchema,
});

export const workspaceMemberSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: roleSchema,
  joinedAt: timestampSchema,
});

export type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;
export type MemberParams = z.infer<typeof memberParamsSchema>;
export type CreateWorkspaceBody = z.infer<typeof createWorkspaceBodySchema>;
export type UpdateWorkspaceBody = z.infer<typeof updateWorkspaceBodySchema>;
export type AddMemberBody = z.infer<typeof addMemberBodySchema>;
