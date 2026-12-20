import { AppError } from "../../common/errors.js";
import type { TreeNode } from "../../storage/db.types.js";
import type { TemplateRepository } from "../../storage/repositories.js";
import { generateHtml } from "./generate-html.js";

/** URL path that serves a template's HTML (GET /generated/:templateId.html). */
export function generatedPublicPath(templateId: string): string {
  return `/generated/${encodeURIComponent(templateId)}.html`;
}

/** Renders a template tree, or fails with 422 TREE_EMPTY when there is nothing to render. */
export function renderTree(tree: TreeNode[]): string {
  if (tree.length === 0) {
    throw new AppError(422, "TREE_EMPTY", "Template tree is empty, add a root element first");
  }
  return generateHtml(tree);
}

/**
 * Nothing is written to disk: the link from `generate` is served by `render`, which renders the
 * template's current tree on every request. Snapshots exist only for sent emails.
 */
export class GenerateService {
  constructor(private readonly templates: TemplateRepository) {}

  /** Checks that the template can be rendered and returns the path that serves its HTML. */
  async generate(templateId: string): Promise<{ publicPath: string }> {
    await this.render(templateId);
    return { publicPath: generatedPublicPath(templateId) };
  }

  /** The template's HTML as of now. */
  async render(templateId: string): Promise<string> {
    return renderTree((await this.templates.get(templateId)).tree);
  }
}
