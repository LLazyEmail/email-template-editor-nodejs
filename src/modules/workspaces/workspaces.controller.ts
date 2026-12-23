import type { Request, Response } from "express";
import { currentUser } from "../auth/session.js";
import type {
  AddMemberBody,
  CreateWorkspaceBody,
  MemberParams,
  UpdateWorkspaceBody,
  WorkspaceParams,
} from "./workspaces.schemas.js";
import type { WorkspacesService } from "./workspaces.service.js";

export class WorkspacesController {
  constructor(private readonly service: WorkspacesService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.service.list(currentUser(req).id));
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const { name } = req.body as CreateWorkspaceBody;
    res.status(201).json(await this.service.create(currentUser(req).id, name));
  };

  rename = async (req: Request<WorkspaceParams>, res: Response): Promise<void> => {
    const { name } = req.body as UpdateWorkspaceBody;
    await this.service.rename(req.params.workspaceId, name);
    res.status(204).end();
  };

  remove = async (req: Request<WorkspaceParams>, res: Response): Promise<void> => {
    await this.service.delete(req.params.workspaceId);
    res.status(204).end();
  };

  listMembers = async (req: Request<WorkspaceParams>, res: Response): Promise<void> => {
    res.json(await this.service.listMembers(req.params.workspaceId));
  };

  addMember = async (req: Request<WorkspaceParams>, res: Response): Promise<void> => {
    const { email } = req.body as AddMemberBody;
    res.status(201).json(await this.service.addMember(req.params.workspaceId, email));
  };

  removeMember = async (req: Request<MemberParams>, res: Response): Promise<void> => {
    const { workspaceId, userId } = req.params;
    await this.service.removeMember(workspaceId, userId, currentUser(req).id);
    res.status(204).end();
  };
}
