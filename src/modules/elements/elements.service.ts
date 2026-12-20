import { ConflictError, NotFoundError } from "../../common/errors.js";
import type { Element } from "../../storage/db.types.js";
import type { TemplateRepository } from "../../storage/repositories.js";
import { touch } from "../templates/templates.helpers.js";
import type { UpdateElementBody } from "./elements.schemas.js";

/** The library of reusable elements of one template. Keys are unique within a template. */
export class ElementsService {
  constructor(private readonly templates: TemplateRepository) {}

  async list(templateId: string): Promise<Element[]> {
    return (await this.templates.get(templateId)).elements;
  }

  async create(templateId: string, element: Element): Promise<Element> {
    await this.templates.update(templateId, (template) => {
      if (template.elements.some((item) => item.key === element.key)) {
        throw new ConflictError(`Element with key "${element.key}" already exists`);
      }
      template.elements.push(element);
      touch(template);
    });
    return element;
  }

  async update(templateId: string, key: string, patch: UpdateElementBody): Promise<void> {
    await this.templates.update(templateId, (template) => {
      const element = template.elements.find((item) => item.key === key);
      if (!element) throw new NotFoundError(`Element with key "${key}" not found`);
      if (patch.title !== undefined) element.title = patch.title;
      if (patch.value !== undefined) element.value = patch.value;
      touch(template);
    });
  }

  async remove(templateId: string, key: string): Promise<void> {
    await this.templates.update(templateId, (template) => {
      const index = template.elements.findIndex((item) => item.key === key);
      if (index === -1) throw new NotFoundError(`Element with key "${key}" not found`);
      template.elements.splice(index, 1);
      touch(template);
    });
  }
}
