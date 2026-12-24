// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBus } from "../../../resources/pdfjs-viewer/core/bus.mjs";
import { installHostBarFeature } from "../../../resources/pdfjs-viewer/features/host-bar/index.mjs";
import {
  CMD_FIND, CMD_PREVIEW_PAGE, CMD_VIEWER_ACTION, EVT_BAR_STATE, EVT_PAGE_PREVIEW,
  isPagePreview, isViewerBarState, resolvePageText, type ViewerBarState,
} from "../../core/pdf-reader-core/contract";
import { PageField } from "../../pages/ReadingPage/components/pdf-reader/bar/PageField";

const BAR: ViewerBarState = { page: 12, label: null, total: 284, scale: 1.1, fit: null, spread: false, modified: false };

describe("resolvePageText", () => {
  it("takes a printed label before a number", () => {
    const labels = ["I", "II", "1", "2"];
    expect(resolvePageText("1", 4, labels)).toBe(3);
    expect(resolvePageText("ii", 4, labels)).toBe(2);
    expect(resolvePageText("4", 4, labels)).toBe(4);
  });

  it("refuses what is not a page of the book", () => {
    for (const text of ["", " ", "0", "285", "-3", "1.5", "abc"]) expect(resolvePageText(text, 284, null)).toBeNull();
    expect(resolvePageText(" 284 ", 284, null)).toBe(284);
  });
});

describe("page field", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  function show() {
    const onGo = vi.fn();
    const requestPreview = vi.fn(() => 7);
    const props = { bar: BAR, focusRequest: 0, chapterForPage: () => "Chapter", requestPreview, onGo };
    const view = render(<PageField {...props} preview={null} />);
    const answer = (preview: Parameters<typeof PageField>[0]["preview"]) => view.rerender(<PageField {...props} preview={preview} />);
    return { onGo, requestPreview, answer, field: screen.getByRole("textbox") as HTMLInputElement };
  }
  const type = (field: HTMLInputElement, value: string) => {
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value } });
    act(() => { vi.advanceTimersByTime(200); });
  };

  it("shows the typed page before going to it", () => {
    const { field, requestPreview, answer, onGo } = show();
    expect(field.value).toBe("12");
    type(field, "40");
    expect(requestPreview).toHaveBeenCalledWith("40");
    answer({ id: 7, page: 40, label: null, image: "data:image/jpeg;base64,AA==" });
    expect(document.querySelector("img")).not.toBeNull();
    expect(onGo).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onGo).toHaveBeenCalledWith("40");
  });

  it("stays when the page does not exist or on Escape", () => {
    const { field, answer, onGo } = show();
    type(field, "999");
    answer({ id: 7, page: null, label: null, image: null });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onGo).not.toHaveBeenCalled();
    expect(field.value).toBe("12");
  });
});

describe("viewer side of the bar", () => {
  function install() {
    const posted: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const dispatched: Array<[string, Record<string, unknown>]> = [];
    const bus = createBus({ post: (type: string, payload: Record<string, unknown>) => posted.push({ type, payload }), matchesParent: () => true });
    const app = {
      eventBus: { on: () => undefined, dispatch: (name: string, detail: Record<string, unknown>) => dispatched.push([name, detail]) },
      pdfViewer: { currentPageLabel: "XII", currentScale: 1.1, currentScaleValue: "page-width", spreadMode: 0, pagesRotation: 0 },
      pdfDocument: {},
      zoomIn: vi.fn(),
    };
    const facade = { readPageCount: () => 20, readCurrentPage: () => 12, readPageLabels: () => null, resolvePageText: () => null };
    installHostBarFeature({ bus, facade, app });
    const send = (type: string, payload: Record<string, unknown>) => bus.handleParentMessage({ data: { version: 1, type, ...payload } });
    return { app, posted, dispatched, send };
  }

  it("reports a valid state and runs actions", () => {
    const { app, posted, send } = install();
    const state = posted.find((item) => item.type === EVT_BAR_STATE)!.payload.bar;
    expect(isViewerBarState(state)).toBe(true);
    expect(state).toMatchObject({ page: 12, label: "XII", total: 20, fit: "width" });
    send(CMD_VIEWER_ACTION, { action: "zoom-in" });
    send(CMD_VIEWER_ACTION, { action: "format-disk" });
    expect(app.zoomIn).toHaveBeenCalledTimes(1);
    send(CMD_VIEWER_ACTION, { action: "spread" });
    expect(app.pdfViewer.spreadMode).toBe(2);
  });

  it("answers a page that does not exist, and steps through a search", async () => {
    const { posted, dispatched, send } = install();
    send(CMD_PREVIEW_PAGE, { id: 3, text: "900" });
    await Promise.resolve();
    const preview = posted.find((item) => item.type === EVT_PAGE_PREVIEW)!.payload.preview;
    expect(isPagePreview(preview)).toBe(true);
    expect(preview).toMatchObject({ id: 3, page: null });
    send(CMD_FIND, { query: "x", matchCase: false, wholeWord: true, step: "previous" });
    expect(dispatched.at(-1)).toMatchObject(["find", { type: "again", findPrevious: true, entireWord: true }]);
  });
});
