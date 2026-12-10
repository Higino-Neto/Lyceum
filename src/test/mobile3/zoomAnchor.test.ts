// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { zoomKeepingAnchor } from "../../mobile/reader/pdf/zoomAnchor";

/**
 * A continuous PDF layout like pdf.js: pages of 600x800 at scale 1, separated
 * by a fixed 18 px gap that does not scale, in a 400x700 scrolling viewport.
 */
function fakeDocument(pageCount = 200) {
  const viewport = document.createElement("div");
  const state = { scale: 1, scrollTop: 0, scrollLeft: 0 };
  const GAP = 18;
  const PADDING = 30;
  Object.defineProperty(viewport, "scrollTop", { get: () => state.scrollTop, set: (value: number) => { state.scrollTop = Math.max(0, value); } });
  Object.defineProperty(viewport, "scrollLeft", { get: () => state.scrollLeft, set: (value: number) => { state.scrollLeft = Math.max(0, value); } });
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 700, right: 400, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.createElement("div");
    page.className = "page";
    page.dataset.pageNumber = String(index + 1);
    page.getBoundingClientRect = () => {
      const width = 600 * state.scale;
      const height = 800 * state.scale;
      const top = PADDING + index * (height + GAP) - state.scrollTop;
      const left = -state.scrollLeft;
      return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
    };
    viewport.appendChild(page);
  }
  const viewer = {
    get currentScale() { return state.scale; },
    // Like pdf.js without an origin: keeps the scroll offset proportionally, which drifts because gaps don't scale.
    updateScale({ scaleFactor }: { scaleFactor: number }) { state.scale *= scaleFactor; state.scrollTop *= scaleFactor; state.scrollLeft *= scaleFactor; },
  };
  const pageAt = (y: number) => {
    const pages = [...viewport.querySelectorAll<HTMLElement>(".page")];
    const hit = pages.find((page) => { const rect = page.getBoundingClientRect(); return rect.top <= y && rect.bottom >= y; });
    return hit ? { page: Number(hit.dataset.pageNumber), offset: (y - hit.getBoundingClientRect().top) / hit.getBoundingClientRect().height } : null;
  };
  return { viewport, viewer, state, pageAt };
}

describe("zoom keeps the reading position", () => {
  it("stays on the same page and spot when zooming deep into a long document", () => {
    const { viewport, viewer, state, pageAt } = fakeDocument();
    state.scrollTop = 150 * (800 + 18) + 200; // around page 151
    const before = pageAt(350);
    zoomKeepingAnchor(viewer, viewport, 2.5);
    const after = pageAt(350);
    expect(after?.page).toBe(before?.page);
    expect(after?.offset).toBeCloseTo(before?.offset ?? 0, 3);
    zoomKeepingAnchor(viewer, viewport, 0.4);
    expect(pageAt(350)?.page).toBe(before?.page);
  });

  it("keeps the point under the fingers fixed during a pinch", () => {
    const { viewport, viewer, state, pageAt } = fakeDocument();
    state.scrollTop = 40 * (800 + 18);
    const finger = { x: 120, y: 500 };
    const before = pageAt(finger.y);
    zoomKeepingAnchor(viewer, viewport, 1.8, finger);
    const after = pageAt(finger.y);
    expect(after?.page).toBe(before?.page);
    expect(after?.offset).toBeCloseTo(before?.offset ?? 0, 3);
  });

  it("ignores a no-op zoom", () => {
    const { viewport, viewer, state } = fakeDocument();
    state.scrollTop = 1234;
    zoomKeepingAnchor(viewer, viewport, 1);
    expect(state.scrollTop).toBe(1234);
  });
});
