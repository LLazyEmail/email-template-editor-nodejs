import type { Request, Response } from "express";
import type { TemplateParams } from "../templates/templates.schemas.js";
import type { CreateElementBody, ElementParams, UpdateElementBody } from "./elements.schemas.js";
import type { ElementsService } from "./elements.service.js";

export class ElementsController {
  constructor(private readonly service: ElementsService) {}

  list = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    res.json(await this.service.list(req.params.templateId));
  };

  create = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const element = req.body as CreateElementBody;
    res.status(201).json(await this.service.create(req.params.templateId, element));
  };

  update = async (req: Request<ElementParams>, res: Response): Promise<void> => {
    const { templateId, key } = req.params;
    await this.service.update(templateId, key, req.body as UpdateElementBody);
    res.status(204).end();
  };

  remove = async (req: Request<ElementParams>, res: Response): Promise<void> => {
    const { templateId, key } = req.params;
    await this.service.remove(templateId, key);
    res.status(204).end();
  };
}
