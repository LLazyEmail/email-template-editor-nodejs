import type { Request, Response } from "express";
import type { TemplateParams } from "../templates/templates.schemas.js";
import type { AddNodeBody, NodeParams, SaveTreeBody, UpdateNodeBody } from "./tree.schemas.js";
import type { TreeService } from "./tree.service.js";

/** HTTP adapter: maps requests to TreeService calls. Input is already validated by the router. */
export class TreeController {
  constructor(private readonly service: TreeService) {}

  getTree = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    res.json(await this.service.getTree(req.params.templateId));
  };

  replaceTree = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const { treeData } = req.body as SaveTreeBody;
    await this.service.replaceTree(req.params.templateId, treeData);
    res.status(204).end();
  };

  addNode = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const { parentKey, item } = req.body as AddNodeBody;
    res.status(201).json(await this.service.addNode(req.params.templateId, parentKey, item));
  };

  updateNode = async (req: Request<NodeParams>, res: Response): Promise<void> => {
    const { templateId, key } = req.params;
    await this.service.updateNode(templateId, key, req.body as UpdateNodeBody);
    res.status(204).end();
  };

  deleteNode = async (req: Request<NodeParams>, res: Response): Promise<void> => {
    const { templateId, key } = req.params;
    await this.service.deleteNode(templateId, key);
    res.status(204).end();
  };
}
