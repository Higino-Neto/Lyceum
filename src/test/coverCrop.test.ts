import { describe, expect, it } from "vitest";
import { COVER_FRAME, cropFor, cropPageBox, cropPixels, isCoverCrop } from "../core/library/coverCrop";

describe("the part of an image used as a cover", () => {
  it("always has the shape of the frame, inside the image", () => {
    for (const image of [0.4, COVER_FRAME, 1, 1.9]) {
      for (const zoom of [0.5, 1, 2.5]) {
        for (const center of [{ x: 0.5, y: 0.5 }, { x: -3, y: 9 }]) {
          const crop = cropFor(image, COVER_FRAME, zoom, center);
          expect((crop.width * image) / crop.height).toBeCloseTo(COVER_FRAME);
          expect(crop.x).toBeGreaterThanOrEqual(0);
          expect(crop.x + crop.width).toBeLessThanOrEqual(1.000001);
          expect(crop.y + crop.height).toBeLessThanOrEqual(1.000001);
          expect(isCoverCrop(crop)).toBe(true);
        }
      }
    }
  });

  it("trims a wide image at its sides only", () => {
    expect(cropFor(1, 0.5)).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    expect(cropPixels(cropFor(1, 0.5), 1000, 1000)).toEqual({ left: 250, top: 0, width: 500, height: 1000 });
  });

  it("refuses anything else", () => {
    expect(isCoverCrop({ x: 0, y: 0, width: 0, height: 1 })).toBe(false);
    expect(isCoverCrop({ x: 0, y: "0", width: 1, height: 1 })).toBe(false);
    expect(isCoverCrop(null)).toBe(false);
  });
});

describe("the part of a PDF page used as a cover", () => {
  // The upper left quarter of what is seen, whichever way the page is turned.
  const corner = { x: 0, y: 0, width: 0.5, height: 0.5 };
  const page = { x: 10, y: 20, width: 100, height: 200 };
  it.each([
    [0, { x: 10, y: 120 }],
    [90, { x: 10, y: 20 }],
    [180, { x: 60, y: 20 }],
    [270, { x: 60, y: 120 }],
    [-90, { x: 60, y: 120 }],
  ])("follows a page turned %i degrees", (rotation, at) => {
    expect(cropPageBox(page, rotation, corner)).toEqual({ ...at, width: 50, height: 100 });
  });
});
