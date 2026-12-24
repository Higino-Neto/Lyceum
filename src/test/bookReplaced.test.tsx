import { beforeEach, describe, expect, it } from "vitest";
import { loadMarksLayer, moveBookStorage } from "../features/reader-tabs/bookIdentity";
import { bookLocation } from "../features/reader-tabs/model/locations";
import { createTab, EMPTY_TABS_STATE, insertTab, replaceBookFile } from "../features/reader-tabs/model/tabsModel";
import { edgeColor, sharedTint } from "../../resources/pdfjs-viewer/features/host-bar/tint.mjs";

const page = (width: number, height: number, paper: number[], ink = 0) => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < width * height; at += 1) pixels.set([...(at % 7 < ink ? [20, 20, 20] : paper), 255], at * 4);
  return pixels;
};

describe("a book written over", () => {
  beforeEach(() => localStorage.clear());

  it("keeps what the reader had, and its tabs, in the new file", () => {
    localStorage.setItem("lyceum:place:old", "12");
    localStorage.setItem("lyceum:other:else", "1");
    moveBookStorage("old", "new", "abcd");
    moveBookStorage("old", "new", "abcd");
    expect(localStorage.getItem("lyceum:place:new")).toBe("12");
    expect(localStorage.getItem("lyceum:place:old")).toBeNull();
    expect(localStorage.getItem("lyceum:other:else")).toBe("1");
    expect(loadMarksLayer("new")).toBe("abcd");

    const state = insertTab(EMPTY_TABS_STATE, { ...createTab(bookLocation("old", "A.pdf", "pdf")), isResolved: true });
    expect(replaceBookFile(state, "old", "new").tabs[0]).toMatchObject({ fileHash: "new", isResolved: false });
    expect(replaceBookFile(state, "x", "new")).toBe(state);
  });

  it("finds the colour of the pages, but not in white ones or pictures", () => {
    const cream = edgeColor(page(64, 90, [246, 238, 220]), 64, 90);
    expect(cream).toEqual([246, 238, 220]);
    expect(edgeColor(page(64, 90, [246, 238, 220], 3), 64, 90)).toBeNull();
    expect(sharedTint([null, cream, cream, cream, cream])).toEqual({ color: "#f6eedc", dark: false });
    expect(sharedTint([cream, [255, 255, 255], [255, 255, 255], [255, 255, 255], null])).toBeNull();
    expect(sharedTint([[29, 29, 32], [29, 29, 32]])).toEqual({ color: "#1d1d20", dark: true });
  });
});
