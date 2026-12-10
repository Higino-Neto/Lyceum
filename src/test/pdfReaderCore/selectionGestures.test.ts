// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStateStore } from "../../../resources/pdfjs-viewer/core/state.mjs";
import { installSelectionFeature } from "../../../resources/pdfjs-viewer/features/selection/index.mjs";

// The selection feature installs document-level listeners, so each viewer
// instance lives in its own test file (jsdom document).
function fakeBus() {
  return { emit: vi.fn(), onCommand: () => () => undefined };
}

function addTextLayer() {
  const page = document.createElement("div");
  page.className = "page";
  page.dataset.pageNumber = "1";
  const layer = document.createElement("div");
  layer.className = "textLayer";
  const span = document.createElement("span");
  layer.append(span);
  page.append(layer);
  document.body.append(page);
  Object.defineProperty(page, "getBoundingClientRect", { value: () => new DOMRect(0, 0, 400, 100) });
  Object.defineProperty(layer, "getBoundingClientRect", { value: () => new DOMRect(0, 0, 400, 100) });
  return { page, layer, span };
}

describe("PDF selection gestures", () => {
  const originalRects = Range.prototype.getClientRects;
  const originalBounds = Range.prototype.getBoundingClientRect;
  const originalRaf = globalThis.requestAnimationFrame;

  afterEach(() => {
    Range.prototype.getClientRects = originalRects;
    Range.prototype.getBoundingClientRect = originalBounds;
    globalThis.requestAnimationFrame = originalRaf;
    document.body.replaceChildren();
    delete (globalThis as { PDFViewerApplication?: unknown }).PDFViewerApplication;
  });

  it("selects a sentence on triple click, extends it with Shift+arrows and resolves margin drags to the nearest line", async () => {
    // Every character is 10px wide on one 16px line starting at x=10.
    Range.prototype.getClientRects = function () {
      return [new DOMRect(10 + this.startOffset * 10, 10, (this.endOffset - this.startOffset) * 10, 16)] as unknown as DOMRectList;
    };
    Range.prototype.getBoundingClientRect = function () {
      return new DOMRect(10 + this.startOffset * 10, 10, (this.endOffset - this.startOffset) * 10, 16);
    };
    globalThis.requestAnimationFrame = (callback) => { callback(0); return 1; };
    (globalThis as { PDFViewerApplication?: unknown }).PDFViewerApplication = {
      initializedPromise: Promise.resolve(),
      eventBus: { on: () => undefined },
    };
    const { span } = addTextLayer();
    span.textContent = "Hello world. Second one.";
    const state = createStateStore();
    installSelectionFeature({ bus: fakeBus(), facade: { getApp: () => ({ page: 1 }) }, state });
    await Promise.resolve();
    const pointer = window.PointerEvent ? "pointer" : "mouse";
    const at = (type: string, clientX: number, clientY = 15) =>
      span.dispatchEvent(new MouseEvent(`${pointer}${type}`, { bubbles: true, cancelable: true, button: 0, clientX, clientY }));

    // x=55 is inside "world"
    for (let click = 0; click < 3; click += 1) {
      at("down", 55);
      at("up", 55);
    }
    expect(state.get("selectedTextForClipboard")).toBe("Hello world.");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true, cancelable: true }));
    expect(state.get("selectedTextForClipboard")).toBe("Hello world");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
    expect(state.get("selectedTextForClipboard")).toBe("Hello world. Second");

    // A fresh drag that ends far below the text (in the margin) clamps to the
    // end of the nearest line instead of stopping or jumping.
    await new Promise((resolve) => setTimeout(resolve, 600));
    at("down", 15);
    at("move", 300, 90);
    at("up", 300, 90);
    expect(state.get("selectedTextForClipboard")).toBe("Hello world. Second one.");
    expect(document.querySelectorAll(".lyceumSelectionRect")).toHaveLength(1);
  });
});
