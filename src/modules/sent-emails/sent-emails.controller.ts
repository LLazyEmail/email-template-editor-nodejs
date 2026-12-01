import type { Request, Response } from "express";
import type { TemplateParams } from "../templates/templates.schemas.js";
import type { SendEmailBody, SentEmailParams } from "./sent-emails.schemas.js";
import type { SentEmailsService } from "./sent-emails.service.js";

export class SentEmailsController {
  constructor(private readonly service: SentEmailsService) {}

  send = async (req: Request<TemplateParams>, res: Response): Promise<void> => {
    const body = req.body as SendEmailBody;
    res.status(201).json(await this.service.send(req.params.templateId, body));
  };

  list = async (_req: Request, res: Response): Promise<void> => {
    res.json(await this.service.list());
  };

  get = async (req: Request<SentEmailParams>, res: Response): Promise<void> => {
    res.json(await this.service.get(req.params.id));
  };
}
