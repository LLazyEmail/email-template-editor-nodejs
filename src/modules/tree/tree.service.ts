import { ConflictError, NotFoundError } from "../../common/errors.js";
import type { TreeNode } from "../../storage/db.types.js";
import type { TemplateRepository } from "../../storage/repositories.js";
import { touch } from "../templates/templates.helpers.js";
import { addNode, collectKeys, deleteNode, updateNode } from "./tree.helpers.js";
import type { UpdateNodeBody } from "./tree.schemas.js";

/** The tree of one template. Node keys are unique within a template. */
export class TreeService {
  constructor(private readonly templates: TemplateRepository) {}

  async getTree(templateId: string): Promise<TreeNode[]> {
    return (await this.templates.get(templateId)).tree;
  }

  async replaceTree(templateId: string, tree: TreeNode[]): Promise<void> {
    await this.templates.update(templateId, (template) => {
      assertUniqueKeys(tree);
      template.tree = tree;
      touch(template);
    });
  }

  async addNode(templateId: string, parentKey: string, item: TreeNode): Promise<TreeNode> {
    await this.templates.update(templateId, (template) => {
      const existing = new Set(collectKeys(template.tree));
      const clash = collectKeys([item]).find((key) => existing.has(key));
      if (clash !== undefined) {
        throw new ConflictError(`Tree node with key "${clash}" already exists`);
      }
      assertUniqueKeys([item]);
      if (!addNode(template.tree, parentKey, item)) {
        throw new NotFoundError(`Parent tree node "${parentKey}" not found`);
      }
      touch(template);
    });
    return item;
  }

  async updateNode(templateId: string, key: string, patch: UpdateNodeBody): Promise<void> {
    await this.templates.update(templateId, (template) => {
      if (!updateNode(template.tree, key, patch)) {
        throw new NotFoundError(`Tree node "${key}" not found`);
      }
      touch(template);
    });
  }

  async deleteNode(templateId: string, key: string): Promise<void> {
    await this.templates.update(templateId, (template) => {
      if (!deleteNode(template.tree, key)) {
        throw new NotFoundError(`Tree node "${key}" not found`);
      }
      touch(template);
    });
  }
}

function assertUniqueKeys(nodes: TreeNode[]): void {
  const seen = new Set<string>();
  for (const key of collectKeys(nodes)) {
    if (seen.has(key)) throw new ConflictError(`Duplicate tree node key "${key}"`);
    seen.add(key);
  }
}
