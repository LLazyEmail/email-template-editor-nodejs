import type { Request, Response } from "express";
import type { WorkspaceParams } from "../workspaces/workspaces.schemas.js";
import type {
  CreateTemplateBody,
  TemplateParams,
  UpdateTemplateBody,
} from "./templates.schemas.js";
import type { TemplatesService } from "./templates.service.js";

export class TemplatesController {
  constructor(private readonly service: TemplatesService) {}

  list = async (req: Request<WorkspaceParams>, res: Response): Promise<void> => {
    res.json(await this.service.list(req.params.workspaceId));
  };

  create = async (req: Request<WorkspaceParams>, res: Response): Promise<void> => {
    const { name } = req.body as CreateTemplateBody;
    res.status(201).json(await this.service.create(req.params.workspaceId, name));
  };

  get = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    res.json(await this.service.get(req.params.templateId));
  };

  rename = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const { name } = req.body as UpdateTemplateBody;
    await this.service.rename(req.params.templateId, name);
    res.status(204).end();
  };

  remove = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    await this.service.delete(req.params.templateId);
    res.status(204).end();
  };
}
