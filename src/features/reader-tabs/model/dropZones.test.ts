import { describe, expect, it } from "vitest";
import { resolveDropTarget } from "./dropZones";

const areas = {
  strip: { left: 0, top: 0, right: 1000, bottom: 36 },
  stage: { left: 0, top: 80, right: 1000, bottom: 800 },
  viewport: { width: 1000, height: 800 },
};

describe("resolveDropTarget", () => {
  it("maps the reading area to left, center and right zones", () => {
    expect(resolveDropTarget({ x: 100, y: 400 }, areas)).toBe("left");
    expect(resolveDropTarget({ x: 500, y: 400 }, areas)).toBe("center");
    expect(resolveDropTarget({ x: 900, y: 400 }, areas)).toBe("right");
  });

  it("keeps a little slop around the strip", () => {
    expect(resolveDropTarget({ x: 300, y: 10 }, areas)).toBe("strip");
    expect(resolveDropTarget({ x: 300, y: 50 }, areas)).toBe("strip");
  });

  it("detects drops outside the window and over other chrome", () => {
    expect(resolveDropTarget({ x: -5, y: 400 }, areas)).toBe("outside");
    expect(resolveDropTarget({ x: 300, y: 900 }, areas)).toBe("outside");
    expect(resolveDropTarget({ x: 300, y: 66 }, areas)).toBeNull();
  });
});
