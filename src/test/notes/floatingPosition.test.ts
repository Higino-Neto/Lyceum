import { describe, expect, it } from "vitest";
import { placeNear } from "../../features/notes/ui/floatingPosition";

describe("placeNear", () => {
  const viewport = { width: 1000, height: 800 };
  it("goes below the anchor, centred and inside the viewport", () => {
    expect(placeNear({ left: 400, top: 100, width: 200, height: 20 }, { width: 300, height: 100 }, viewport)).toEqual({ left: 350, top: 130 });
    expect(placeNear({ left: 950, top: 100, width: 40, height: 20 }, { width: 300, height: 100 }, viewport).left).toBe(692);
  });
  it("goes above when there is no room below", () => {
    expect(placeNear({ left: 400, top: 740, width: 200, height: 20 }, { width: 300, height: 100 }, viewport).top).toBe(630);
  });
});
