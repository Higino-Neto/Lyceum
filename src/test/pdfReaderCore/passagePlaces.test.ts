import { describe, expect, it } from "vitest";
import { choosePlaces, isWhole, letterFinder } from "../../../resources/pdfjs-viewer/features/annotations/passages.mjs";

const place = (at: number, whole = true) => ({ at, whole });

describe("places of a passage known by its words", () => {
  it("tells a word from the same letters inside another", () => {
    // "being in" → "beingin"
    const at = letterFinder([0], [[0, 1, 2, 3, 4, 6, 7]], () => "being in");
    expect(isWhole({ start: 2, end: 4, until: 2 }, "in", at)).toBe(false);
    expect(isWhole({ start: 5, end: 7, until: 2 }, "in", at)).toBe(true);
    expect(isWhole({ start: 5, end: 6, until: 1 }, "in", at)).toBe(false);
  });

  it("measures how far a passage is by those that are in one place only", () => {
    // Half of the book was read: the last passage said to be at its end is at 0.5.
    const passages = [
      { near: 0.5, places: [place(0.25)] },
      { near: 1, places: [place(0.5)] },
      { near: 0.8, places: [place(0.1), place(0.41), place(0.8), place(0.4, false)] },
      { near: 0.2, places: [] },
    ];
    expect(choosePlaces(passages).map((chosen: { at: number } | null) => chosen?.at)).toEqual([0.25, 0.5, 0.41, undefined]);
  });
});
