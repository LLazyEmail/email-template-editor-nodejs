import type { Request, Response } from "express";
import type { TemplateParams } from "../templates/templates.schemas.js";
import type { GenerateService } from "./generate.service.js";

export class GenerateController {
  constructor(private readonly service: GenerateService) {}

  generate = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const { publicPath } = await this.service.generate(req.params.templateId);
    res.json({ url: `${req.protocol}://${req.get("host")}${publicPath}` });
  };

  show = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    // Render before setting the type: an error must go out as JSON.
    const html = await this.service.render(req.params.templateId);
    res.type("html").send(html);
  };
}
