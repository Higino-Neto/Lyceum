import { describe, expect, it } from "vitest";
import { buildWebChapterTree, currentWebChapterId } from "./webChapters";

describe("web chapters", () => {
  const headings = [
    { level: 1, text: "Guide" },
    { level: 2, text: "Intro" },
    { level: 3, text: "Setup" },
    { level: 2, text: "Usage" },
    { level: 2, text: "Intro" },
  ];

  it("nests headings by level and drops a lone page title", () => {
    const tree = buildWebChapterTree(headings);
    expect(tree.map((node) => node.title)).toEqual(["Intro", "Usage", "Intro"]);
    expect(tree[0]!.children[0]).toMatchObject({ title: "Setup", page: 3, depth: 1 });
    expect(tree[2]!.id).toBe("2:intro#1");
  });

  it("finds the chapter being read", () => {
    const tree = buildWebChapterTree(headings);
    expect(currentWebChapterId(tree, 2)).toBe("3:setup");
    expect(currentWebChapterId(tree, 3)).toBe("2:usage");
    expect(currentWebChapterId(tree, -1)).toBeNull();
  });
});
