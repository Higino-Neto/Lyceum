import { describe, expect, it } from "vitest";
import {
  cameraForPage,
  cameraWithPagePointAt,
  clampCamera,
  currentPageIndex,
  layoutPages,
  pagePointAt,
  pinchFrame,
  renderWidth,
  visiblePages,
  zoomAfterResize,
  zoomAround,
  PAGE_GAP,
} from "../../mobile/reader/pdf/surface/geometry";
import { expandTile } from "../../mobile/reader/pdf/surface/PdfSurface";

const a4 = { width: 595, height: 842 };
const portrait = { width: 360, height: 640 };

describe("PDF surface layout", () => {
  it("stacks pages at the screen width in the continuous flow", () => {
    const layout = layoutPages([a4, a4, { width: 842, height: 595 }], portrait, "continuous");
    expect(layout.slots[0]).toMatchObject({ x: 0, y: 0, width: 360 });
    expect(layout.slots[0].height).toBeCloseTo(360 * (842 / 595));
    expect(layout.slots[1].y).toBeCloseTo(layout.slots[0].height + PAGE_GAP);
    // A landscape page keeps its proportions at the same width.
    expect(layout.slots[2].height).toBeCloseTo(360 * (595 / 842));
  });

  it("fits each page in its own screen cell in the paged flow", () => {
    const layout = layoutPages([a4, a4], portrait, "paged");
    expect(layout.width).toBe(720);
    expect(layout.slots[1].x).toBeGreaterThanOrEqual(360);
    expect(layout.slots[0].height).toBeLessThanOrEqual(640);
  });

  it("lists only the pages on screen", () => {
    const layout = layoutPages(Array.from({ length: 50 }, () => a4), portrait, "continuous");
    const camera = cameraForPage(layout, { zoom: 1, tx: 0, ty: 0 }, portrait, 20);
    const pages = visiblePages(layout, camera, portrait);
    expect(pages[0]).toBe(20);
    expect(pages.length).toBeLessThanOrEqual(2);
    expect(currentPageIndex(layout, camera, portrait)).toBe(20);
  });
});

describe("PDF surface camera", () => {
  const layout = layoutPages(Array.from({ length: 10 }, () => a4), portrait, "continuous");

  it("keeps the point under the fingers still while zooming", () => {
    const camera = { zoom: 1, tx: 0, ty: -500 };
    const focus = { x: 120, y: 300 };
    const before = { x: (focus.x - camera.tx) / camera.zoom, y: (focus.y - camera.ty) / camera.zoom };
    const zoomed = zoomAround(camera, 2.5, focus);
    expect((focus.x - zoomed.tx) / zoomed.zoom).toBeCloseTo(before.x);
    expect((focus.y - zoomed.ty) / zoomed.zoom).toBeCloseTo(before.y);
  });

  it("zooms and pans in one two-finger motion", () => {
    const start = { zoom: 1, tx: 0, ty: -400 };
    const startMid = { x: 180, y: 300 };
    const frame = pinchFrame(start, startMid, 100, { x: 220, y: 340 }, 200);
    expect(frame.zoom).toBeCloseTo(2);
    // The content point first under the fingers follows their midpoint.
    const contentX = (startMid.x - start.tx) / start.zoom;
    const contentY = (startMid.y - start.ty) / start.zoom;
    expect(contentX * frame.zoom + frame.tx).toBeCloseTo(220);
    expect(contentY * frame.zoom + frame.ty).toBeCloseTo(340);
  });

  it("keeps the document on screen and centres it when zoomed out", () => {
    const outside = clampCamera({ zoom: 2, tx: 300, ty: 200 }, layout, portrait);
    expect(outside.tx).toBe(0);
    expect(outside.ty).toBe(0);
    const zoomedOut = clampCamera({ zoom: 0.5, tx: -50, ty: -100 }, layout, portrait);
    expect(zoomedOut.tx).toBeCloseTo((360 - 180) / 2);
  });

  it("puts the same spot of the page back in the middle after turning the phone", () => {
    const camera = { zoom: 1, tx: 0, ty: -1500 };
    const centre = pagePointAt(layout, camera, { x: 180, y: 320 });
    const landscape = { width: 740, height: 360 };
    const wide = layoutPages(Array.from({ length: 10 }, () => a4), landscape, "continuous");
    const turned = cameraWithPagePointAt(wide, landscape, centre, { x: 370, y: 180 }, zoomAfterResize(camera.zoom, 360, 740));
    const back = pagePointAt(wide, turned, { x: 370, y: 180 });
    expect(back.page).toBe(centre.page);
    expect(back.fy).toBeCloseTo(centre.fy, 3);
    // At the page width it stays at the page width: a sideways phone shows a bigger page.
    expect(turned.zoom).toBe(1);
  });

  it("keeps the text size when the phone turns while zoomed in", () => {
    expect(zoomAfterResize(3, 360, 740)).toBeCloseTo(3 * 360 / 740);
    expect(zoomAfterResize(1.2, 360, 740)).toBe(1);
  });
});

describe("PDF surface images", () => {
  it("rounds render widths so nearby zooms reuse images", () => {
    expect(renderWidth(360, 2, 5000)).toBe(720);
    expect(renderWidth(361, 2, 5000)).toBe(840);
    expect(renderWidth(2000, 2, 1800)).toBe(1800);
  });

  it("draws a margin around the visible part of a zoomed page, on a grid", () => {
    const tile = expandTile({ x: 0.3, y: 0.4, width: 0.2, height: 0.1 });
    expect(tile.x).toBeLessThanOrEqual(0.26);
    expect(tile.x + tile.width).toBeGreaterThanOrEqual(0.54);
    expect(tile.y).toBeLessThanOrEqual(0.38);
    expect((tile.x * 64) % 1).toBe(0);
  });
});
