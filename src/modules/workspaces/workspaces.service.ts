import { randomUUID } from "node:crypto";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import type { WorkspaceMember } from "../../storage/db.types.js";
import type {
  UserRepository,
  WorkspaceRepository,
  WorkspaceWithRole,
} from "../../storage/repositories.js";

/**
 * Workspaces and their members. Each workspace has one admin, the user who created it.
 * Whether the caller may use a workspace at all is checked before (see access.ts).
 */
export class WorkspacesService {
  constructor(
    private readonly workspaces: WorkspaceRepository,
    private readonly users: UserRepository,
  ) {}

  async list(userId: string): Promise<WorkspaceWithRole[]> {
    return this.workspaces.listOfUser(userId);
  }

  async create(userId: string, name: string): Promise<WorkspaceWithRole> {
    const workspace = { id: randomUUID(), name, createdAt: new Date().toISOString() };
    await this.workspaces.create(workspace, userId);
    return { ...workspace, role: "admin" };
  }

  async rename(workspaceId: string, name: string): Promise<void> {
    await this.workspaces.rename(workspaceId, name);
  }

  async delete(workspaceId: string): Promise<void> {
    await this.workspaces.delete(workspaceId);
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return this.workspaces.listMembers(workspaceId);
  }

  async addMember(workspaceId: string, email: string): Promise<WorkspaceMember> {
    const user = await this.users.findByEmail(email);
    if (!user) {
      throw new AppError(
        404,
        "USER_NOT_FOUND",
        `No account with the email ${email}. Ask the person to register first.`,
      );
    }
    await this.workspaces.addMember(workspaceId, user.id, "member");
    const member = (await this.workspaces.listMembers(workspaceId)).find(
      ({ userId }) => userId === user.id,
    );
    if (!member) throw new ConflictError("The member was removed again");
    return member;
  }

  /** The admin removes anybody else; members can only remove themselves (leave). */
  async removeMember(workspaceId: string, userId: string, callerId: string): Promise<void> {
    if (userId !== callerId && (await this.workspaces.roleIn(workspaceId, callerId)) !== "admin") {
      throw new ForbiddenError("Only an admin can remove other members");
    }
    const role = await this.workspaces.roleIn(workspaceId, userId);
    if (role === null) throw new NotFoundError("This person is not a member of the workspace");
    if (role === "admin") {
      throw new AppError(
        409,
        "LAST_ADMIN",
        "The admin cannot leave the workspace. Delete the workspace instead.",
      );
    }
    await this.workspaces.removeMember(workspaceId, userId);
  }
}
