import { describe, expect, it } from "vitest";
import { missingNeighbours, previewDirName, previewSize, previewWindow } from "../../mobile/reader/pdf/pagePreviews";

describe("page previews", () => {
  it("keeps page proportions at the preview width", () => {
    expect(previewSize(1200, 1600)).toEqual({ width: 240, height: 320 });
    expect(previewSize(100, 200)).toEqual({ width: 100, height: 200 });
    expect(previewSize(0, 0).width).toBe(240);
  });

  it("asks for the nearest missing pages first, reading direction before going back", () => {
    expect(missingNeighbours(10, 100, new Set([10, 11]), 2)).toEqual([9, 12, 8]);
    expect(missingNeighbours(1, 3, new Set(), 5)).toEqual([1, 2, 3]);
  });

  it("bounds the window of pages that carry a preview", () => {
    expect(previewWindow(3, 500, 6)).toEqual({ first: 1, last: 9 });
    expect(previewWindow(498, 500, 6)).toEqual({ first: 492, last: 500 });
  });

  it("keeps book ids safe as folder names", () => {
    expect(previewDirName("book_a/b c")).toBe("lyceum-pdf-previews/book_a-b-c");
  });
});
