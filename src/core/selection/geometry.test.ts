import { describe, expect, it } from "vitest";
import { buildSelectionBoxes, groupSelectionLines, withVerticalBand, type SelectionRect } from "./geometry";

const r = (left: number, top: number, width: number, height = 10, whitespace = false): SelectionRect => ({
  left, top, right: left + width, bottom: top + height, ...(whitespace ? { whitespace } : {}),
});

function overlapArea(boxes: ReturnType<typeof buildSelectionBoxes>) {
  let area = 0;
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
      if (w > 0 && h > 0) area += w * h;
    }
  }
  return area;
}

describe("buildSelectionBoxes", () => {
  it("returns nothing for empty, zero-sized or non-finite input", () => {
    expect(buildSelectionBoxes([])).toEqual([]);
    expect(buildSelectionBoxes([r(0, 0, 0), r(5, 5, 10, 0.1), { left: NaN, top: 0, right: 1, bottom: 1 }])).toEqual([]);
  });

  it("merges the runs of one line and bridges word gaps", () => {
    const boxes = buildSelectionBoxes([r(0, 0, 30), r(34, 0, 20), r(60, 0, 25)]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ left: 0, top: 0, width: 85, height: 10 });
  });

  it("keeps columns apart when the gutter is wider than the bridge", () => {
    const boxes = buildSelectionBoxes([r(0, 0, 100), r(130, 0, 100)]);
    expect(boxes.map((box) => box.left)).toEqual([0, 130]);
  });

  it("never lets whitespace widen a line past its glyphs", () => {
    const boxes = buildSelectionBoxes([r(0, 0, 40), r(40, 0, 6, 10, true), r(46, 0, 30), r(76, 0, 6, 10, true)]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.left + boxes[0]!.width).toBe(76);
    // whitespace-only selections draw nothing
    expect(buildSelectionBoxes([r(0, 0, 6, 10, true)])).toEqual([]);
  });

  it("absorbs superscripts into the line without growing it vertically", () => {
    const boxes = buildSelectionBoxes([r(0, 10, 50, 10), r(50, 7, 6, 6), r(56, 10, 40, 10)]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ top: 10, height: 10, left: 0, width: 96 });
  });

  it("closes the leading between lines of a paragraph so they meet without overlap", () => {
    const boxes = buildSelectionBoxes([r(20, 0, 80), r(0, 13, 100), r(0, 26, 50)]);
    expect(boxes).toHaveLength(3);
    expect(boxes[0]!.top + boxes[0]!.height).toBeCloseTo(boxes[1]!.top);
    expect(boxes[1]!.top + boxes[1]!.height).toBeCloseTo(boxes[2]!.top);
    expect(boxes[0]!.top).toBe(0);
    expect(boxes[2]!.top + boxes[2]!.height).toBe(36);
    expect(overlapArea(boxes)).toBe(0);
  });

  it("leaves paragraph gaps open", () => {
    const boxes = buildSelectionBoxes([r(0, 0, 100), r(0, 30, 100)]);
    expect(boxes[0]!.height).toBe(10);
    expect(boxes[1]!.top).toBe(30);
  });

  it("splits overlapping lines of tight display type half-way", () => {
    const boxes = buildSelectionBoxes([r(0, 0, 100, 30), r(0, 25, 100, 30)]);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.top + boxes[0]!.height).toBeCloseTo(27.5);
    expect(boxes[1]!.top).toBeCloseTo(27.5);
    expect(overlapArea(boxes)).toBe(0);
  });

  it("clips a small box (fraction numerator) out of the line it overlaps", () => {
    const boxes = buildSelectionBoxes([r(0, 20, 100, 12), r(40, 12, 20, 7), r(40, 16, 20, 4)]);
    expect(overlapArea(boxes)).toBe(0);
    const line = boxes.find((box) => box.height === 12)!;
    expect(line).toMatchObject({ left: 0, width: 100, top: 20 });
  });

  it("clips boxes to the given bounds", () => {
    const boxes = buildSelectionBoxes([r(-10, -5, 50), r(90, 20, 50)], { clip: { left: 0, top: 0, right: 100, bottom: 100 } });
    expect(boxes[0]).toMatchObject({ left: 0, top: 0, width: 40, height: 5 });
    expect(boxes[1]).toMatchObject({ left: 90, width: 10 });
  });

  it("rounds only exposed corners", () => {
    const [first, second, third] = buildSelectionBoxes([r(40, 0, 60), r(0, 12, 100), r(0, 24, 30)]);
    // first line starts mid-line: its bottom corners are inner corners of the block
    expect(first!.corners).toEqual({ tl: true, tr: true, br: false, bl: false });
    // full middle line: left/top-right covered, bottom-right exposed (last line is short)
    expect(second!.corners).toEqual({ tl: true, tr: false, br: true, bl: false });
    expect(third!.corners).toEqual({ tl: false, tr: false, br: true, bl: true });
  });

  it("handles per-glyph runs (RTL text layers) as one line", () => {
    const glyphs = Array.from({ length: 30 }, (_, index) => r(300 - index * 9, 0, 8.4));
    const boxes = buildSelectionBoxes(glyphs);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.width).toBeCloseTo(300 + 8.4 - 39);
  });
});

describe("groupSelectionLines", () => {
  it("groups by vertical overlap, not by first rect", () => {
    const lines = groupSelectionLines([r(0, 0, 10), r(20, 2, 10), r(0, 14, 10)]);
    expect(lines.map((line) => line.rects.length)).toEqual([2, 1]);
  });
});

describe("withVerticalBand", () => {
  it("replaces the vertical extent only when the band is usable", () => {
    expect(withVerticalBand(r(0, 0, 10, 14), { top: 2, bottom: 12 })).toMatchObject({ top: 2, bottom: 12, left: 0 });
    expect(withVerticalBand(r(0, 0, 10, 14), { top: 2, bottom: 2.2 })).toMatchObject({ top: 0, bottom: 14 });
    expect(withVerticalBand(r(0, 0, 10, 14), null)).toMatchObject({ top: 0, bottom: 14 });
  });
});
