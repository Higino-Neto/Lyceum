import { describe, expect, it } from "vitest";
import { booksInBox, indexAfterKey } from "./gridGeometry";

describe("where the books are in the list", () => {
  const grid = { count: 10, columns: 4, rowHeight: 110, gap: 10, offset: 50, width: 418, inset: 4 };
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

  it("a box takes the books it touches, also the ones that are not drawn", () => {
    expect(booksInBox(box(0, 0, 150, 60), grid)).toEqual([0, 1]);
    expect(booksInBox(box(0, 0, 420, 5000), grid)).toHaveLength(10);
    expect(booksInBox(box(0, 0, 420, 40), grid)).toEqual([]);
  });

  it("the space between books belongs to none", () => {
    expect(booksInBox(box(0, 152, 420, 158), grid)).toEqual([]);
    expect(booksInBox(box(100, 60, 108, 70), grid)).toEqual([]);
  });

  it("a table row goes from side to side", () => {
    expect(booksInBox(box(0, 90, 10, 200), { ...grid, columns: 1, rowHeight: 56, gap: 0, inset: 0 })).toEqual([0, 1, 2]);
  });

  it("arrows keep the column and stop at the ends", () => {
    const at = { count: 10, columns: 4, rowsInSight: 2 };
    expect(indexAfterKey("ArrowDown", 1, at)).toBe(5);
    expect(indexAfterKey("ArrowDown", 7, at)).toBe(9);
    expect(indexAfterKey("ArrowDown", 9, at)).toBe(9);
    expect(indexAfterKey("ArrowUp", 2, at)).toBe(2);
    expect(indexAfterKey("ArrowLeft", 0, at)).toBe(0);
    expect(indexAfterKey("PageDown", 0, at)).toBe(8);
    expect(indexAfterKey("End", 0, at)).toBe(9);
    expect(indexAfterKey("ArrowRight", -1, at)).toBe(0);
    expect(indexAfterKey("ArrowRight", 0, { ...at, columns: 1 })).toBeNull();
    expect(indexAfterKey("a", 0, at)).toBeNull();
  });
});
