import { describe, expect, it } from "vitest";
import { AppError } from "../../common/errors.js";
import type { TreeNode } from "../../storage/db.types.js";
import { generateHtml } from "./generate-html.js";
import { generatedFilePath, generatedPublicPath, renderTree } from "./generate.service.js";

describe("generateHtml: deeper trees", () => {
  it("renders nested children before inserting them into their parent", () => {
    const tree: TreeNode[] = [
      {
        key: "r",
        title: "root",
        value: "<main>{{section}}</main>",
        children: [
          {
            key: "s",
            title: "{{section}}",
            value: "<section>{{item}}</section>",
            children: [{ key: "i", title: "{{item}}", value: "Item" }],
          },
        ],
      },
    ];
    expect(generateHtml(tree)).toBe("<main><section>Item</section></main>");
  });

  it("uses the value of a child with an empty children array as-is", () => {
    const tree: TreeNode[] = [
      {
        key: "r",
        title: "root",
        value: "[{{a}}]",
        children: [{ key: "a", title: "{{a}}", value: "A", children: [] }],
      },
    ];
    expect(generateHtml(tree)).toBe("[A]");
  });

  it("leaves the parent unchanged when a child's placeholder is not present", () => {
    const tree: TreeNode[] = [
      {
        key: "r",
        title: "root",
        value: "<p>no slot</p>",
        children: [{ key: "a", title: "{{missing}}", value: "A" }],
      },
    ];
    expect(generateHtml(tree)).toBe("<p>no slot</p>");
  });

  it("renders only the first root when the tree has several roots", () => {
    const tree: TreeNode[] = [
      { key: "r1", title: "root", value: "first" },
      { key: "r2", title: "root", value: "second" },
    ];
    expect(generateHtml(tree)).toBe("first");
  });
});

describe("renderTree", () => {
  it("fails with 422 TREE_EMPTY for an empty tree", () => {
    let error: unknown;
    try {
      renderTree([]);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 422, code: "TREE_EMPTY" });
  });

  it("returns the rendered HTML for a non-empty tree", () => {
    expect(renderTree([{ key: "r", title: "root", value: "<p>hi</p>" }])).toBe("<p>hi</p>");
  });
});

describe("generated file paths", () => {
  it("builds the public URL and file path from the template id", () => {
    expect(generatedPublicPath("t1")).toBe("/generated/t1.html");
    expect(generatedFilePath("/srv/public", "t1")).toBe("/srv/public/generated/t1.html");
  });

  it("never lets a template id escape the generated directory", () => {
    expect(generatedFilePath("/srv/public", "../../etc/passwd")).toBe(
      "/srv/public/generated/passwd.html",
    );
  });
});
