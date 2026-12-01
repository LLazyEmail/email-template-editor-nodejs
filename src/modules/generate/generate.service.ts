import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError } from "../../common/errors.js";
import type { TreeNode } from "../../storage/db.types.js";
import type { TemplateStore } from "../../storage/template-store.js";
import { findTemplate } from "../templates/templates.helpers.js";
import { generateHtml } from "./generate-html.js";

const GENERATED_DIR = "generated";

/** URL path of a template's generated HTML file (served from the public directory). */
export function generatedPublicPath(templateId: string): string {
  return `/${GENERATED_DIR}/${encodeURIComponent(templateId)}.html`;
}

/** File system path of a template's generated HTML file. `templateId` is validated by the router. */
export function generatedFilePath(publicDir: string, templateId: string): string {
  return path.join(publicDir, GENERATED_DIR, `${path.basename(templateId)}.html`);
}

/** Renders a template tree, or fails with 422 TREE_EMPTY when there is nothing to render. */
export function renderTree(tree: TreeNode[]): string {
  if (tree.length === 0) {
    throw new AppError(422, "TREE_EMPTY", "Template tree is empty, add a root element first");
  }
  return generateHtml(tree);
}

export class GenerateService {
  constructor(
    private readonly store: TemplateStore,
    private readonly publicDir: string,
  ) {}

  /** Renders the template's tree to `<publicDir>/generated/<templateId>.html`; returns its public path. */
  async generate(templateId: string): Promise<{ publicPath: string }> {
    const html = renderTree(findTemplate(await this.store.read(), templateId).tree);
    const target = generatedFilePath(this.publicDir, templateId);
    const tmp = `${target}.${randomUUID()}.tmp`;

    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(tmp, html);
    await rename(tmp, target);

    return { publicPath: generatedPublicPath(templateId) };
  }
}
