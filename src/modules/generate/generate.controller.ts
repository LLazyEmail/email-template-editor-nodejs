import type { Request, Response } from "express";
import type { TemplateParams } from "../templates/templates.schemas.js";
import type { GenerateService } from "./generate.service.js";

export class GenerateController {
  constructor(private readonly service: GenerateService) {}

  generate = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const { publicPath } = await this.service.generate(req.params.templateId);
    res.json({ url: `${req.protocol}://${req.get("host")}${publicPath}` });
  };
}
