import type { Request, Response } from "express";
import type { TemplateParams } from "../templates/templates.schemas.js";
import type { GenerateService } from "./generate.service.js";

/** No scripts, forms or access to the origin; links may still open in a new tab. */
const GENERATED_HTML_CSP = "sandbox allow-popups allow-popups-to-escape-sandbox";

export class GenerateController {
  constructor(private readonly service: GenerateService) {}

  generate = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const { publicPath } = await this.service.generate(req.params.templateId);
    res.json({ url: `${req.protocol}://${req.get("host")}${publicPath}` });
  };

  show = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    // Render before setting the type: an error must go out as JSON.
    const html = await this.service.render(req.params.templateId);
    // Users write this HTML and it is served from the API's own origin. Without the sandbox, a
    // script in it could call the API with the session cookie of whoever opens the link.
    res.set("Content-Security-Policy", GENERATED_HTML_CSP);
    res.type("html").send(html);
  };
}
