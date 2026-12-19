import { describe, expect, it } from "vitest";
import type { TreeNode } from "../../storage/db.types.js";
import { addNode, collectKeys, deleteNode, findNode, updateNode } from "./tree.helpers.js";

const leaf = (key: string): TreeNode => ({ key, title: key, value: key });

describe("tree helpers: edge cases", () => {
  it("work on an empty tree", () => {
    const tree: TreeNode[] = [];
    expect(findNode(tree, "a")).toBeUndefined();
    expect(collectKeys(tree)).toEqual([]);
    expect(addNode(tree, "a", leaf("b"))).toBe(false);
    expect(updateNode(tree, "a", { value: "x" })).toBe(false);
    expect(deleteNode(tree, "a")).toBe(false);
    expect(tree).toEqual([]);
  });

  it("skip nodes whose children are missing while searching deeper", () => {
    const tree: TreeNode[] = [
      leaf("a"),
      { key: "b", title: "b", value: "", children: [leaf("c")] },
    ];
    expect(findNode(tree, "c")?.key).toBe("c");
    expect(collectKeys(tree)).toEqual(["a", "b", "c"]);
    expect(deleteNode(tree, "c")).toBe(true);
    expect(collectKeys(tree)).toEqual(["a", "b"]);
  });

  it("collectKeys appends to a caller-provided array and returns it", () => {
    const into = ["existing"];
    const result = collectKeys([leaf("a")], into);
    expect(result).toBe(into);
    expect(into).toEqual(["existing", "a"]);
  });

  it("updateNode can change only the title and leaves the value untouched", () => {
    const tree = [{ key: "a", title: "old", value: "keep" }];
    expect(updateNode(tree, "a", { title: "new" })).toBe(true);
    expect(tree[0]).toEqual({ key: "a", title: "new", value: "keep" });
  });

  it("updateNode with an empty patch still reports the node as found", () => {
    const tree = [{ key: "a", title: "t", value: "v" }];
    expect(updateNode(tree, "a", {})).toBe(true);
    expect(tree[0]).toEqual({ key: "a", title: "t", value: "v" });
  });

  it("updateNode and deleteNode find nodes nested several levels deep", () => {
    const tree: TreeNode[] = [
      {
        key: "r",
        title: "r",
        value: "",
        children: [{ key: "a", title: "a", value: "", children: [leaf("deep")] }],
      },
    ];
    expect(updateNode(tree, "deep", { value: "changed" })).toBe(true);
    expect(findNode(tree, "deep")?.value).toBe("changed");
    expect(deleteNode(tree, "deep")).toBe(true);
    expect(collectKeys(tree)).toEqual(["r", "a"]);
  });

  it("addNode appends several children in insertion order", () => {
    const tree: TreeNode[] = [{ key: "r", title: "r", value: "" }];
    expect(addNode(tree, "r", leaf("a"))).toBe(true);
    expect(addNode(tree, "r", leaf("b"))).toBe(true);
    expect(addNode(tree, "b", leaf("c"))).toBe(true);
    expect(collectKeys(tree)).toEqual(["r", "a", "b", "c"]);
  });

  it("deleteNode removes a root node together with its subtree", () => {
    const tree: TreeNode[] = [
      { key: "r1", title: "r1", value: "", children: [leaf("a")] },
      leaf("r2"),
    ];
    expect(deleteNode(tree, "r1")).toBe(true);
    expect(collectKeys(tree)).toEqual(["r2"]);
  });
});
