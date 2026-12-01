import { ConflictError, NotFoundError } from "../../common/errors.js";
import type { TreeNode } from "../../storage/db.types.js";
import type { TemplateStore } from "../../storage/template-store.js";
import { findTemplate, touch } from "../templates/templates.helpers.js";
import { addNode, collectKeys, deleteNode, updateNode } from "./tree.helpers.js";
import type { UpdateNodeBody } from "./tree.schemas.js";

/** The tree of one template. Node keys are unique within a template. */
export class TreeService {
  constructor(private readonly store: TemplateStore) {}

  async getTree(templateId: string): Promise<TreeNode[]> {
    return findTemplate(await this.store.read(), templateId).tree;
  }

  async replaceTree(templateId: string, tree: TreeNode[]): Promise<void> {
    await this.store.update((data) => {
      const template = findTemplate(data, templateId);
      assertUniqueKeys(tree);
      template.tree = tree;
      touch(template);
    });
  }

  async addNode(templateId: string, parentKey: string, item: TreeNode): Promise<TreeNode> {
    await this.store.update((data) => {
      const template = findTemplate(data, templateId);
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
    await this.store.update((data) => {
      const template = findTemplate(data, templateId);
      if (!updateNode(template.tree, key, patch)) {
        throw new NotFoundError(`Tree node "${key}" not found`);
      }
      touch(template);
    });
  }

  async deleteNode(templateId: string, key: string): Promise<void> {
    await this.store.update((data) => {
      const template = findTemplate(data, templateId);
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
