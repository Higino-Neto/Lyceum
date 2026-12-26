import { describe, expect, it } from "vitest";
import { DENSITIES, VIEW_MODES, nextIn, zoomView } from "../pages/Library/components/viewOptions";

describe("the views and sizes of the library", () => {
  it("zooms through every size of every view, and stops at the ends", () => {
    let at = { mode: VIEW_MODES[0]!.mode, density: DENSITIES[0]! };
    const seen = [`${at.mode}:${at.density}`];
    for (let next = zoomView(at.mode, at.density, 1); next; next = zoomView(at.mode, at.density, 1)) {
      expect(zoomView(next.mode, next.density, -1)).toEqual(at);
      at = next;
      seen.push(`${at.mode}:${at.density}`);
    }
    expect(new Set(seen).size).toBe(VIEW_MODES.length * DENSITIES.length);
    expect(zoomView(VIEW_MODES[0]!.mode, DENSITIES[0]!, -1)).toBeNull();
  });

  it("goes around when a button is pressed again and again", () => {
    expect(nextIn(["a", "b"], "a")).toBe("b");
    expect(nextIn(["a", "b"], "b")).toBe("a");
  });
});
