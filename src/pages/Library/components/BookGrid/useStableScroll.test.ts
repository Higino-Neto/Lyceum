import { describe, expect, it } from "vitest";
import { fittingLabels } from "./bookFiles";
import { scrollAfterLayout } from "./useStableScroll";

const wide = { columns: 6, rowHeight: 300, offset: 40 };
const narrow = { columns: 3, rowHeight: 320, offset: 40 };
const placeOf = (index: number, layout: typeof wide, scrollTop: number) => layout.offset + Math.floor(index / layout.columns) * layout.rowHeight - scrollTop;

describe("scrollAfterLayout", () => {
  it("leaves the clicked book where it was", () => {
    const after = scrollAfterLayout(wide, narrow, 3000, 800, 64);
    expect(placeOf(64, narrow, after)).toBe(placeOf(64, wide, 3000));
    expect(scrollAfterLayout(narrow, wide, after, 800, 64)).toBe(3000);
  });

  it("brings all of the row into sight", () => {
    const after = scrollAfterLayout(wide, narrow, 3200, 800, 78);
    expect(placeOf(78, narrow, after)).toBe(800 - 320);
  });

  it("holds the first book in sight when the chosen one is far away", () => {
    const after = scrollAfterLayout(wide, narrow, 3040, 800, 0);
    expect(placeOf(60, narrow, after)).toBe(0);
  });

  it("stays at the top", () => {
    expect(scrollAfterLayout(wide, narrow, 0, 800, -1)).toBe(0);
  });
});

describe("fittingLabels", () => {
  it("shows all the formats, or one at least", () => {
    expect(fittingLabels(["EPUB", "PDF"], 9)).toBe(2);
    expect(fittingLabels(["EPUB", "PDF", "AZW3", "MOBI"], 9)).toBe(2);
    expect(fittingLabels(["EPUB", "PDF"], 6)).toBe(1);
    expect(fittingLabels(["LYCEUM", "HTMLZ", "PDF"], 6)).toBe(1);
  });
});
