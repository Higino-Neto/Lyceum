// Custom text selection over PDF.js text layers. Lyceum renders its own
// selection overlay so the reader can offer actions from a clean,
// zoom-independent payload while copying remains available.
//
// Geometry (see docs/selection-system.md):
//  - Vertical extent comes from each text span's em box (PDF.js sizes spans
//    with line-height 1 at the PDF font height, top = baseline - ascent), not
//    from the fallback font's taller content area, so boxes hug the glyphs.
//  - Horizontal extent comes from Range rects (PDF.js scales spans with
//    scaleX to the PDF advance widths, so these match the canvas glyphs).
//  - src/core/selection/geometry.ts merges them into per-line boxes with no
//    overlaps, bridged word gaps and closed line seams.
//  - Boxes are positioned in % of the text layer, so they follow zoom (which
//    PDF.js applies through CSS --scale-factor) without any JS until the
//    text layer re-renders.
import { onViewerBooted } from "../../core/lifecycle.mjs";
import {
  buildSelectionBoxes,
  buildTextLayerModel,
  findSentenceBounds,
  findWordBounds,
  makeLayerRect,
  projectRectsToPage,
  CMD_SET_NOTE_CONTEXT,
  CMD_SET_STRINGS,
  EVT_NOTE_SELECTION,
  CMD_SET_HIGHLIGHTER,
} from "../../lyceum-core.mjs";

const SELECTABLE_TEXT_SPAN_SELECTOR = ".textLayer span:not([role='img'])";
const TEXT_LAYER_SELECTOR = ".textLayer";
const SELECTION_LAYER_CLASS = "lyceumSelectionLayer";
const SELECTION_RECT_CLASS = "lyceumSelectionRect";
const SELECTION_TOOLBAR_ID = "lyceumSelectionToolbar";

const DEFAULT_NOTE_STRINGS = {
  toolbar: "Selected text actions",
  highlight: "Highlight",
  note: "Note",
  attach: "Add to",
  copy: "Copy",
  translate: "Translate",
};
const ICON_NOTE = "M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z";
const ICON_ATTACH = "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7";
const ICON_TRANSLATE = "m5 8 6 6 M4 14l6-6 2-3 M2 5h12 M7 2h1 m14 20-5-10-5 10 M14 18h6";
const ICON_COPY = "M8 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M4 17H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h11";

const HIT_TEST_PADDING = 1.5;
/** Pointer may drift this far (px) above/below a line and still be "on" it. */
const LINE_SNAP_PADDING = 3;
/** A line counts as being under the pointer horizontally within this slack. */
const COLUMN_SLACK = 24;
const MULTI_CLICK_MS = 500;
const MULTI_CLICK_DISTANCE = 6;
const LONG_PRESS_MS = 450;
const LONG_PRESS_TOLERANCE = 10;
const BOX_RADIUS = 3;

export function installSelectionFeature({ bus, facade, state }) {
  let modelCache = new WeakMap();
  let noteStrings = { ...DEFAULT_NOTE_STRINGS };
  let noteContext = { attachTitle: null, colors: [], lastColor: "yellow", translate: false };
  /** True while any overlay box is in the DOM; lets idle renders bail out. */
  let overlayShown = false;
  let lastPointerDown = { time: 0, x: 0, y: 0, count: 0 };
  let longPress = null;

  bus.onCommand(CMD_SET_STRINGS, data => {
    const notes = data?.notes;
    if (notes && typeof notes === "object") {
      for (const key of Object.keys(DEFAULT_NOTE_STRINGS)) {
        if (typeof notes[key] === "string" && notes[key]) noteStrings[key] = notes[key];
      }
    }
  });
  /** With the highlighter on, a finished selection becomes a highlight at once. */
  let highlighter = false;
  bus.onCommand(CMD_SET_HIGHLIGHTER, data => {
    highlighter = data?.active === true;
    document.documentElement.toggleAttribute("data-lyceum-highlighter", highlighter);
    if (highlighter && state.get("selectionComplete") && state.get("currentSelectionPayload")?.text) {
      emitNoteAction("highlight", noteContext.lastColor);
    }
  });
  bus.onCommand(CMD_SET_NOTE_CONTEXT, data => {
    noteContext = {
      attachTitle: typeof data?.attachTitle === "string" && data.attachTitle ? data.attachTitle : null,
      colors: Array.isArray(data?.colors)
        ? data.colors.filter(color => color && typeof color.id === "string" && typeof color.swatch === "string")
        : [],
      lastColor: typeof data?.lastColor === "string" ? data.lastColor : "yellow",
      translate: data?.translate === true,
      readOnly: data?.readOnly === true,
    };
    const payload = state.get("currentSelectionPayload");
    if (payload && document.getElementById(SELECTION_TOOLBAR_ID)) renderSelectionToolbar(payload);
  });

  const getApp = () => facade.getApp();
  const finitePositive = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
  };

  function getTextLayerFromTarget(target) {
    return target instanceof Element ? target.closest(TEXT_LAYER_SELECTOR) : null;
  }

  function getTextNodesInSpan(span) {
    const nodes = [];
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });

    let node;
    while ((node = walker.nextNode())) {
      nodes.push(node);
    }

    return nodes;
  }

  /**
   * The glyph band of a text span: its em box (line-height 1 at the PDF font
   * height). Null for rotated or unmeasurable spans, which keep Range heights.
   */
  function getSpanBand(span, bounds) {
    if (span.style?.transform?.includes("rotate")) return null;
    const rect = span.getBoundingClientRect();
    const top = rect.top - bounds.top;
    const bottom = rect.bottom - bounds.top;
    return bottom - top >= 0.5 && Number.isFinite(top) ? { top, bottom } : null;
  }

  function toBandRect(rect, band) {
    if (!band) return rect;
    // Keep the band inside the measured run: a span box is never taller than
    // the fallback font's content area, so this only trims.
    const top = Math.max(rect.top, band.top);
    const bottom = Math.min(rect.bottom, band.bottom);
    if (bottom - top < 0.5) return rect;
    return { ...rect, top, bottom, height: bottom - top };
  }

  function getTextLayerModel(textLayer) {
    const bounds = textLayer.getBoundingClientRect();
    const spans = textLayer.querySelectorAll(SELECTABLE_TEXT_SPAN_SELECTOR);
    const signature = [
      spans.length,
      Math.round(bounds.width * 100),
      Math.round(bounds.height * 100),
    ].join(":");
    const cached = modelCache.get(textLayer);

    if (cached?.signature === signature) {
      cached.bounds = bounds;
      return cached;
    }

    const seeds = [];
    let seedIndex = 0;
    for (const span of spans) {
      if (
        span.closest(`.${SELECTION_LAYER_CLASS}`) ||
        span.classList.contains("markedContent") ||
        !span.textContent
      ) {
        continue;
      }

      const band = getSpanBand(span, bounds);
      for (const node of getTextNodesInSpan(span)) {
        const text = node.nodeValue ?? "";
        if (!text) {
          continue;
        }

        const range = document.createRange();
        range.selectNodeContents(node);

        const rects = Array.from(range.getClientRects())
          .map(rect => makeLayerRect(rect, bounds))
          .filter(Boolean)
          .map(rect => toBandRect(rect, band));

        range.detach?.();

        if (rects.length === 0) {
          continue;
        }

        seeds.push({ key: String(seedIndex), node, span, text, rects, band });
        seedIndex += 1;
      }
    }

    const base = buildTextLayerModel(
      seeds.map(seed => ({ key: seed.key, text: seed.text, rects: seed.rects })),
      signature,
    );

    const byKey = new Map(seeds.map(seed => [seed.key, seed]));
    const breaks = [];
    let previous = null;
    for (const item of base.items) {
      const seed = byKey.get(item.key);
      item.node = seed?.node ?? null;
      item.span = seed?.span ?? null;
      item.band = seed?.band ?? null;
      item.whitespace = !item.text.trim();
      if (previous && previous.lineIndex !== item.lineIndex) breaks.push(item.start);
      previous = item;
    }

    const model = {
      ...base,
      bounds,
      text: base.items.map(item => item.text).join(""),
      // Offsets where a visual line starts: a virtual line break for word and
      // sentence boundaries (PDF text layers carry no newline characters).
      breaks,
    };
    modelCache.set(textLayer, model);
    return model;
  }

  function getRenderedTextLayers() {
    return Array.from(document.querySelectorAll(TEXT_LAYER_SELECTOR));
  }

  function getTextLayerForPage(page) {
    return document.querySelector(`.page[data-page-number="${page}"] .textLayer`);
  }

  function comparePositions(first, second) {
    if (first.page !== second.page) {
      return first.page - second.page;
    }

    return first.offset - second.offset;
  }

  function getNormalizedSelection() {
    if (!state.get("customSelection")) {
      return null;
    }

    const selection = state.get("customSelection");
    return comparePositions(selection.anchor, selection.focus) <= 0
      ? { start: selection.anchor, end: selection.focus }
      : { start: selection.focus, end: selection.anchor };
  }

  function findItemAtLayerPoint(model, x, y, padding = HIT_TEST_PADDING) {
    for (const item of model.items) {
      for (const rect of item.rects) {
        if (
          x >= rect.left - padding &&
          x <= rect.right + padding &&
          y >= rect.top - padding &&
          y <= rect.bottom + padding
        ) {
          return { item, rect };
        }
      }
    }

    return null;
  }

  function charEdges(range, item, index, bounds) {
    range.setStart(item.node, index);
    range.setEnd(item.node, index + 1);
    const rect = range.getBoundingClientRect();
    return { left: rect.left - bounds.left, right: rect.right - bounds.left };
  }

  function estimateOffsetInItem(item, rect, x) {
    if (item.text.length <= 1 || rect.width <= 0 || !item.node) {
      if (item.text.length === 1 && rect.width > 0) {
        return x > (rect.left + rect.right) / 2 ? item.end : item.start;
      }
      return item.start;
    }
    // PDF text spans may use kerning and variable-width glyphs: read real
    // character boxes. Glyph positions are monotonic along the run, so a
    // binary search needs ~log2(n) layout reads instead of n per pointer move.
    const range = document.createRange();
    const bounds = item.span.closest(TEXT_LAYER_SELECTOR).getBoundingClientRect();
    const length = item.text.length;
    const first = charEdges(range, item, 0, bounds);
    const last = charEdges(range, item, length - 1, bounds);
    const rtl = (first.left + first.right) / 2 > (last.left + last.right) / 2;
    let low = 0;
    let high = length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      const edges = charEdges(range, item, middle, bounds);
      const center = (edges.left + edges.right) / 2;
      if (rtl ? x < center : x > center) low = middle + 1;
      else high = middle;
    }
    const edges = charEdges(range, item, low, bounds);
    range.detach?.();
    const center = (edges.left + edges.right) / 2;
    const after = rtl ? x < center : x > center;
    return item.start + low + (after ? 1 : 0);
  }

  function linePosition(textLayer, line, x) {
    const page = getPageNumberForTextLayer(textLayer);
    if (x <= line.left) {
      return { page, offset: line.items[0].start };
    }
    if (x >= line.right) {
      return { page, offset: line.items[line.items.length - 1].end };
    }

    let closest = null;
    for (const item of line.items) {
      for (const rect of item.rects) {
        if (x >= rect.left && x <= rect.right) {
          return { page, offset: estimateOffsetInItem(item, rect, x) };
        }

        for (const candidate of [
          { distance: Math.abs(x - rect.left), offset: item.start },
          { distance: Math.abs(x - rect.right), offset: item.end },
        ]) {
          if (!closest || candidate.distance < closest.distance) {
            closest = candidate;
          }
        }
      }
    }

    return closest ? { page, offset: closest.offset } : null;
  }

  /**
   * Resolves a point that is not on a glyph (margins, leading, gutters) to the
   * nearest sensible text position, so a drag always follows the pointer and
   * never jumps to the whole page. Lines under the pointer horizontally win
   * over lines of another column; above/below all text clamps to the first or
   * last line of that column.
   */
  function getNearestLinePosition(textLayer, model, x, y) {
    if (model.lines.length === 0) return null;
    const inColumn = model.lines.filter(line => x >= line.left - COLUMN_SLACK && x <= line.right + COLUMN_SLACK);
    const candidates = inColumn.length > 0 ? inColumn : model.lines;

    let best = null;
    let bestDistance = Infinity;
    for (const line of candidates) {
      const distance = y < line.top - LINE_SNAP_PADDING
        ? line.top - y
        : y > line.bottom + LINE_SNAP_PADDING ? y - line.bottom : 0;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = line;
      }
    }
    if (!best) return null;
    if (bestDistance > 0) {
      // Between two lines, the pointer belongs to the line below it once it
      // passes the midpoint; above the first line it means "line start", below
      // the last it means "line end" (like native selection).
      const above = y < best.top;
      if (above && best === candidates[0]) {
        return { page: getPageNumberForTextLayer(textLayer), offset: best.items[0].start };
      }
      if (!above && best === candidates[candidates.length - 1]) {
        return { page: getPageNumberForTextLayer(textLayer), offset: best.items[best.items.length - 1].end };
      }
    }
    return linePosition(textLayer, best, x);
  }

  function getTextPositionFromPoint(event, { allowLineClamp = false } = {}) {
    const textLayer =
      getRenderedTextLayers().find(layer => {
        const bounds = layer.getBoundingClientRect();
        return (
          event.clientX >= bounds.left &&
          event.clientX <= bounds.right &&
          event.clientY >= bounds.top &&
          event.clientY <= bounds.bottom
        );
      }) ??
      getTextLayerFromTarget(event.target) ??
      // Off every page (gutter, scrollbar, outside the window) while dragging:
      // keep resolving against the page the selection currently ends on.
      (allowLineClamp && state.get("activeSelectionDrag")
        ? getTextLayerForPage(state.get("activeSelectionDrag").focus.page)
        : null);

    if (!textLayer) {
      return null;
    }

    const model = getTextLayerModel(textLayer);
    const x = event.clientX - model.bounds.left;
    const y = event.clientY - model.bounds.top;
    const hit = findItemAtLayerPoint(model, x, y);

    if (hit) {
      return { page: getPageNumberForTextLayer(textLayer), offset: estimateOffsetInItem(hit.item, hit.rect, x) };
    }

    return allowLineClamp ? getNearestLinePosition(textLayer, model, x, y) : null;
  }

  /** Line-start offsets around `offset`, so words/sentences never cross a line we cannot see as a space. */
  function lineSpan(model, offset) {
    let start = 0;
    let end = model.textLength;
    for (const lineStart of model.breaks) {
      if (lineStart <= offset) start = lineStart;
      else {
        end = lineStart;
        break;
      }
    }
    return { start, end };
  }

  function getBoundsAt(point, granularity) {
    const textLayer = getTextLayerForPage(point.page);
    if (!textLayer) return null;
    const model = getTextLayerModel(textLayer);
    if (!model.text) return null;
    if (granularity === "word") {
      const line = lineSpan(model, Math.min(point.offset, Math.max(0, model.textLength - 1)));
      const local = findWordBounds(model.text.slice(line.start, line.end), point.offset - line.start);
      return local ? { start: line.start + local.start, end: line.start + local.end } : null;
    }
    // Sentences may span lines; line starts act as whitespace boundaries.
    return findSentenceBounds(model.text, point.offset, new Set(model.breaks));
  }

  function getGranularSelectionAt(point, granularity) {
    const bounds = getBoundsAt(point, granularity);
    if (!bounds) return null;
    return {
      anchor: { page: point.page, offset: bounds.start },
      focus: { page: point.page, offset: bounds.end },
    };
  }

  function clearNativeSelection() {
    const selection = document.getSelection();
    if (selection && selection.rangeCount > 0) {
      selection.removeAllRanges();
    }
  }

  function stopSelectionEvent(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function getOrCreateSelectionLayer(textLayer) {
    let layer = textLayer.querySelector(`:scope > .${SELECTION_LAYER_CLASS}`);
    if (!layer) {
      layer = document.createElement("div");
      layer.className = SELECTION_LAYER_CLASS;
      layer.setAttribute("aria-hidden", "true");
      textLayer.append(layer);
    }
    return layer;
  }

  function clearSelectionOverlays() {
    if (!overlayShown) return;
    for (const layer of document.querySelectorAll(`.${SELECTION_LAYER_CLASS}`)) {
      layer.replaceChildren();
    }
    overlayShown = false;
  }

  function clearSelectionToolbar() {
    document.getElementById(SELECTION_TOOLBAR_ID)?.remove();
  }

  function clearCustomSelection() {
    state.set("activeSelectionDrag", null);
    state.set("customSelection", null);
    state.set("selectionComplete", false);
    state.set("toolbarDismissed", false);
    state.set("currentSelectionPayload", null);
    state.set("selectedTextForClipboard", "");
    clearNativeSelection();
    clearSelectionOverlays();
    clearSelectionToolbar();
  }

  function getPageElementForTextLayer(textLayer) {
    return textLayer.closest?.(".page") ?? null;
  }

  function getPageNumberForTextLayer(textLayer) {
    const pageElement = getPageElementForTextLayer(textLayer);
    const pageNumber = Number(pageElement?.dataset?.pageNumber);
    return Number.isFinite(pageNumber) && pageNumber > 0
      ? Math.round(pageNumber)
      : finitePositive(getApp()?.page, 1);
  }

  function getPartialItemRects(item, startOffset, endOffset, layerBounds) {
    const rects = [];

    if (startOffset <= item.start && endOffset >= item.end) {
      return item.whitespace ? item.rects.map(rect => ({ ...rect, whitespace: true })) : item.rects;
    }

    const localStart = Math.max(0, startOffset - item.start);
    const localEnd = Math.min(item.text.length, endOffset - item.start);
    if (localStart >= localEnd) {
      return rects;
    }

    const range = document.createRange();
    range.setStart(item.node, localStart);
    range.setEnd(item.node, localEnd);
    const whitespace = !item.text.slice(localStart, localEnd).trim();

    for (const rect of range.getClientRects()) {
      const layerRect = makeLayerRect(rect, layerBounds);
      if (layerRect) {
        const banded = toBandRect(layerRect, item.band);
        rects.push(whitespace ? { ...banded, whitespace: true } : banded);
      }
    }

    range.detach?.();
    return rects;
  }

  function getSelectedLayerBoxes(textLayer, startOffset, endOffset) {
    const model = getTextLayerModel(textLayer);
    const rects = [];

    for (const item of model.items) {
      if (item.end <= startOffset || item.start >= endOffset) {
        continue;
      }

      rects.push(...getPartialItemRects(item, startOffset, endOffset, model.bounds));
    }

    return buildSelectionBoxes(rects, {
      radius: BOX_RADIUS,
      clip: { left: 0, top: 0, right: model.bounds.width, bottom: model.bounds.height },
    });
  }

  function getSelectedTextForLayer(textLayer, startOffset, endOffset) {
    const model = getTextLayerModel(textLayer);
    const pieces = [];
    let previousLine = null;

    for (const item of model.items) {
      if (item.end <= startOffset || item.start >= endOffset) {
        continue;
      }

      const localStart = Math.max(0, startOffset - item.start);
      const localEnd = Math.min(item.text.length, endOffset - item.start);
      const text = item.text.slice(localStart, localEnd);
      if (!text) {
        continue;
      }

      if (previousLine !== null && previousLine !== item.lineIndex) {
        pieces.push("\n");
      }

      pieces.push(text);
      previousLine = item.lineIndex;
    }

    return pieces.join("");
  }

  function positionSelectionToolbar() {
    const toolbar = document.getElementById(SELECTION_TOOLBAR_ID);
    const selection = getNormalizedSelection();
    const layer = selection && getTextLayerForPage(selection.end.page);
    const rects = layer?.querySelectorAll(`.${SELECTION_RECT_CLASS}`);
    const lastRect = rects?.[rects.length - 1]?.getBoundingClientRect();
    if (!toolbar || !lastRect) {
      clearSelectionToolbar();
      return;
    }
    const gap = 12;
    const width = toolbar.offsetWidth;
    const height = toolbar.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, lastRect.left));
    const below = lastRect.bottom + gap;
    let top = below;
    if (below + height + 8 > window.innerHeight) {
      const startLayer = getTextLayerForPage(selection.start.page);
      const firstRect = startLayer?.querySelector(`.${SELECTION_RECT_CLASS}`)?.getBoundingClientRect();
      if (!firstRect || firstRect.top < height + gap + 8) {
        clearSelectionToolbar();
        return;
      }
      top = firstRect.top - height - gap;
    }
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
  }

  function svgIcon(icon) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", icon);
    svg.append(path);
    return svg;
  }

  function createAction(label, icon, action, { text = label, title = label, className = "" } = {}) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `lyceumSelectionAction ${className}`.trim();
    button.title = title;
    button.setAttribute("aria-label", title);
    const content = document.createElement("span");
    content.className = "lyceumSelectionActionText";
    content.textContent = text;
    button.append(svgIcon(icon), content);
    button.addEventListener("click", event => {
      stopSelectionEvent(event);
      void action();
    });
    return button;
  }

  function selectionFrameRect() {
    const rects = Array.from(document.querySelectorAll(`.${SELECTION_RECT_CLASS}`)).map(element => element.getBoundingClientRect());
    if (rects.length === 0) return { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };
    const left = Math.min(...rects.map(rect => rect.left));
    const top = Math.min(...rects.map(rect => rect.top));
    const right = Math.max(...rects.map(rect => rect.right));
    const bottom = Math.max(...rects.map(rect => rect.bottom));
    return { left, top, width: right - left, height: bottom - top };
  }

  /**
   * Books set as pages: the first line of the selection, in points, and the
   * sentence around it (for the dictionary). PDFs keep only their rectangles.
   */
  function placeInText({ text, page, rects }) {
    if (!document.documentElement.dataset.lyceumPages) return {};
    const view = getApp()?.pdfViewer?.getPageView(page - 1);
    const first = rects.find(rect => rect.page === page);
    if (!view || !first) return {};
    const points = fraction => (fraction * view.div.offsetHeight - view.div.clientTop) / view.viewport.scale;
    const spot = { page, top: Math.max(0, points(first.top)), bottom: points(first.top + first.height) };
    const spans = [...view.div.querySelectorAll(".textLayer span")].filter(span => !span.childElementCount);
    let [body, start] = ["", 0];
    const middle = view.div.getBoundingClientRect().top + (first.top + first.height / 2) * view.div.offsetHeight;
    for (const span of spans) {
      if (span.getBoundingClientRect().bottom < middle) start = body.length + 1;
      body += `${body.endsWith("-") ? "" : " "}${span.textContent}`;
    }
    const words = text.replace(/\s+/g, " ").trim();
    const at = body.indexOf(words, start) >= 0 ? body.indexOf(words, start) : body.indexOf(words);
    const bounds = at >= 0 ? findSentenceBounds(body, at) : null;
    const sentence = (bounds ? body.slice(bounds.start, bounds.end) : words).replace(/\s+/g, " ").trim().slice(0, 600);
    return { spot, sentence };
  }

  /** Hands the selection to the host as a note action, then clears it. */
  function emitNoteAction(action, color) {
    const payload = state.get("currentSelectionPayload");
    if (!payload?.text) return;
    bus.emit(EVT_NOTE_SELECTION, {
      action,
      ...(color ? { color } : {}),
      selection: { ...payload, ...placeInText(payload) },
      rect: selectionFrameRect(),
    });
    clearCustomSelection();
  }

  async function copySelection() {
    const payload = state.get("currentSelectionPayload");
    if (!payload?.text) return;
    try {
      await navigator.clipboard.writeText(payload.text);
    } catch {
      const temporary = document.createElement("textarea");
      temporary.value = payload.text;
      temporary.style.position = "fixed";
      temporary.style.opacity = "0";
      document.body.append(temporary);
      temporary.select();
      document.execCommand("copy");
      temporary.remove();
    }
    state.set("toolbarDismissed", true);
    clearSelectionToolbar();
  }

  function renderSelectionToolbar(payload) {
    clearSelectionToolbar();
    if (!payload?.text || !state.get("selectionComplete") || state.get("toolbarDismissed")) return;
    if (highlighter && !noteContext.readOnly) {
      queueMicrotask(() => emitNoteAction("highlight", noteContext.lastColor));
      return;
    }
    const toolbar = document.createElement("div");
    toolbar.id = SELECTION_TOOLBAR_ID;
    toolbar.className = "lyceumSelectionToolbar";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", noteStrings.toolbar);

    if (noteContext.colors.length > 0) {
      const swatches = document.createElement("div");
      swatches.className = "lyceumSelectionSwatches";
      for (const color of noteContext.colors) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "lyceumSelectionSwatch";
        const label = `${noteStrings.highlight}: ${color.label || color.id}${color.id === noteContext.lastColor ? " (H)" : ""}`;
        button.title = label;
        button.setAttribute("aria-label", label);
        const dot = document.createElement("span");
        dot.style.background = color.swatch;
        button.append(dot);
        button.addEventListener("click", event => {
          stopSelectionEvent(event);
          emitNoteAction("highlight", color.id);
        });
        swatches.append(button);
      }
      toolbar.append(swatches);
      const divider = document.createElement("span");
      divider.className = "lyceumSelectionDivider";
      toolbar.append(divider);
    }

    if (!noteContext.readOnly) {
      toolbar.append(createAction(noteStrings.note, ICON_NOTE, () => emitNoteAction("note"), {
        title: `${noteStrings.note} (N)`,
      }));
    }
    if (noteContext.attachTitle) {
      toolbar.append(createAction(noteStrings.attach, ICON_ATTACH, () => emitNoteAction("attach"), {
        text: noteContext.attachTitle,
        title: `${noteStrings.attach}: ${noteContext.attachTitle} (A)`,
        className: "lyceumSelectionAttach",
      }));
    }
    if (noteContext.translate) {
      toolbar.append(createAction(noteStrings.translate, ICON_TRANSLATE, () => emitNoteAction("translate"), {
        title: `${noteStrings.translate} (T)`,
      }));
    }
    toolbar.append(createAction(noteStrings.copy, ICON_COPY, () => copySelection(), { text: "", title: noteStrings.copy }));
    toolbar.addEventListener("pointerdown", event => event.stopPropagation());
    document.body.append(toolbar);
    positionSelectionToolbar();
  }

  function cornerRadius({ tl, tr, br, bl }) {
    const value = flag => (flag ? "var(--lyceum-selection-radius, 3px)" : "0");
    return `${value(tl)} ${value(tr)} ${value(br)} ${value(bl)}`;
  }

  /**
   * Reconciles the overlay of one text layer with `boxes`: existing elements
   * are updated in place (no flicker, no re-triggered fade); only new line
   * boxes are created (and fade in, if motion is on); extras are removed.
   */
  function drawBoxes(layer, boxes, bounds) {
    const existing = layer.children;
    const width = bounds.width || 1;
    const height = bounds.height || 1;
    for (let index = 0; index < boxes.length; index += 1) {
      const box = boxes[index];
      let element = existing[index];
      if (!element) {
        element = document.createElement("div");
        element.className = SELECTION_RECT_CLASS;
        layer.append(element);
      }
      const style = element.style;
      const left = `${((box.left / width) * 100).toFixed(4)}%`;
      const top = `${((box.top / height) * 100).toFixed(4)}%`;
      const boxWidth = `${((box.width / width) * 100).toFixed(4)}%`;
      const boxHeight = `${((box.height / height) * 100).toFixed(4)}%`;
      const radius = cornerRadius(box.corners);
      if (style.left !== left) style.left = left;
      if (style.top !== top) style.top = top;
      if (style.width !== boxWidth) style.width = boxWidth;
      if (style.height !== boxHeight) style.height = boxHeight;
      if (element.dataset.radius !== radius) {
        element.dataset.radius = radius;
        style.borderRadius = radius;
      }
    }
    while (existing.length > boxes.length) existing[existing.length - 1].remove();
  }

  function renderCustomSelection() {
    const normalized = getNormalizedSelection();
    if (!normalized || comparePositions(normalized.start, normalized.end) === 0) {
      clearSelectionOverlays();
      clearSelectionToolbar();
      state.set("selectedTextForClipboard", "");
      state.set("currentSelectionPayload", null);
      return;
    }

    const textLayers = getRenderedTextLayers();
    const textParts = [];
    const payloadRects = [];
    let payloadPage = null;
    // Pages PDF.js has not rendered (or already evicted) are skipped; their
    // overlays are drawn when their text layers render. The payload is only
    // rebuilt when both ends are present, so it never loses text.
    const bothEndsRendered = Boolean(
      getTextLayerForPage(normalized.start.page) && getTextLayerForPage(normalized.end.page),
    );

    let drawn = false;
    for (const textLayer of textLayers) {
      const pageNumber = getPageNumberForTextLayer(textLayer);
      const existingLayer = textLayer.querySelector(`:scope > .${SELECTION_LAYER_CLASS}`);
      if (pageNumber < normalized.start.page || pageNumber > normalized.end.page) {
        existingLayer?.replaceChildren();
        continue;
      }
      const model = getTextLayerModel(textLayer);
      const startOffset = pageNumber === normalized.start.page ? normalized.start.offset : 0;
      const endOffset = pageNumber === normalized.end.page ? normalized.end.offset : model.textLength;

      if (startOffset >= endOffset) {
        existingLayer?.replaceChildren();
        continue;
      }

      const boxes = getSelectedLayerBoxes(textLayer, startOffset, endOffset);
      const layer = existingLayer ?? getOrCreateSelectionLayer(textLayer);
      const pageElement = getPageElementForTextLayer(textLayer);
      const layerBounds = model.bounds;
      drawBoxes(layer, boxes, layerBounds);
      drawn ||= boxes.length > 0;

      if (pageElement) {
        const ratioRects = projectRectsToPage(
          boxes,
          layerBounds,
          pageElement.getBoundingClientRect(),
          pageNumber,
        );
        payloadRects.push(...ratioRects);
        payloadPage ??= ratioRects[0]?.page;
      }

      const layerText = getSelectedTextForLayer(textLayer, startOffset, endOffset);
      if (layerText) {
        if (textParts.length > 0) {
          textParts.push("\n");
        }
        textParts.push(layerText);
      }
    }
    overlayShown = drawn;
    if (!bothEndsRendered) return;

    state.set("selectedTextForClipboard", textParts.join(""));
    const text = state.get("selectedTextForClipboard").trim();
    if (!text || payloadRects.length === 0) {
      state.set("currentSelectionPayload", null);
      clearSelectionToolbar();
      return;
    }
    const payload = {
      text,
      page: payloadPage ?? finitePositive(getApp()?.page, 1),
      rects: payloadRects,
    };
    state.set("currentSelectionPayload", payload);
    if (!state.get("selectionComplete") || state.get("toolbarDismissed")) {
      clearSelectionToolbar();
    } else if (document.getElementById(SELECTION_TOOLBAR_ID)) {
      // The toolbar reads the payload from state at click time: only move it.
      positionSelectionToolbar();
    } else {
      renderSelectionToolbar(payload);
    }
  }

  function scheduleCustomSelectionRender() {
    if (state.get("customSelectionRenderQueued")) {
      return;
    }
    // Idle (nothing selected, nothing drawn): page renders and zooms cost nothing.
    if (!state.get("customSelection") && !overlayShown) {
      return;
    }

    state.set("customSelectionRenderQueued", true);
    requestAnimationFrame(() => {
      state.set("customSelectionRenderQueued", false);
      renderCustomSelection();
    });
  }

  /** Applies word/sentence granularity to a drag that started with a double/triple click. */
  function snapToGranularity(drag, focus) {
    if (!drag.granularity) return { anchor: drag.anchor, focus };
    const bounds = getBoundsAt(focus, drag.granularity);
    const origin = drag.origin;
    if (comparePositions(focus, origin.start) < 0) {
      return {
        anchor: origin.end,
        focus: bounds ? { page: focus.page, offset: Math.min(bounds.start, focus.offset) } : focus,
      };
    }
    if (comparePositions(focus, origin.end) > 0) {
      return {
        anchor: origin.start,
        focus: bounds ? { page: focus.page, offset: Math.max(bounds.end, focus.offset) } : focus,
      };
    }
    return { anchor: origin.start, focus: origin.end };
  }

  function updateCustomSelection(focus) {
    const drag = state.get("activeSelectionDrag");
    if (!drag) {
      return;
    }

    const next = snapToGranularity(drag, focus);
    const current = state.get("customSelection");
    drag.focus = next.focus;
    if (
      current &&
      comparePositions(current.anchor, next.anchor) === 0 &&
      comparePositions(current.focus, next.focus) === 0
    ) {
      return; // same text range: no render needed for this pointer move
    }
    state.set("customSelection", next);
    clearNativeSelection();
    scheduleCustomSelectionRender();
  }

  function countClicks(event) {
    const now = event.timeStamp || performance.now();
    const close =
      now - lastPointerDown.time < MULTI_CLICK_MS &&
      Math.hypot(event.clientX - lastPointerDown.x, event.clientY - lastPointerDown.y) <= MULTI_CLICK_DISTANCE;
    const count = close ? Math.min(3, lastPointerDown.count + 1) : 1;
    lastPointerDown = { time: now, x: event.clientX, y: event.clientY, count: count === 3 ? 0 : count };
    return count;
  }

  function startGranularSelection(point, granularity, { drag = true } = {}) {
    const selection = getGranularSelectionAt(point, granularity);
    if (!selection) return false;
    state.set("customSelection", selection);
    state.set(
      "activeSelectionDrag",
      drag
        ? {
            anchor: selection.anchor,
            focus: selection.focus,
            granularity,
            origin: { start: selection.anchor, end: selection.focus },
          }
        : null,
    );
    state.set("selectionComplete", !drag);
    state.set("toolbarDismissed", false);
    clearNativeSelection();
    scheduleCustomSelectionRender();
    return true;
  }

  function cancelLongPress() {
    if (longPress) {
      clearTimeout(longPress.timer);
      longPress = null;
    }
  }

  // A press beside the text (margin, gap, around the sheet): the selection
  // starts once the pointer, still down, reaches some text.
  let waiting = null;

  function waitForText(event) {
    waiting = null;
    if (event.pointerType === "touch" || document.documentElement.hasAttribute("data-lyceum-editing")) return;
    const view = document.getElementById("viewerContainer");
    if (!view?.contains(event.target) || event.target.closest("a, button, input, textarea, select, [role=button], .annotationEditorLayer .freeTextEditor")) return;
    // The scrollbars.
    const box = view.getBoundingClientRect();
    if (event.clientX >= box.left + view.clientWidth || event.clientY >= box.top + view.clientHeight) return;
    waiting = { clientX: event.clientX, clientY: event.clientY, target: event.target };
  }

  /**
   * Where a selection pressed beside the text begins: on the same line, at the
   * press; otherwise at the start of the first line after it when the pointer
   * went down, or the end of the last one before it when it went up.
   */
  function anchorFromBlank(press, reached, event) {
    const textLayer = getTextLayerForPage(reached.page);
    const model = textLayer && getTextLayerModel(textLayer);
    if (!model) return reached;
    const x = press.clientX - model.bounds.left;
    const y = press.clientY - model.bounds.top;
    const at = model.lines.find(line => reached.offset >= line.items[0].start && reached.offset <= line.items[line.items.length - 1].end);
    if (!at) return reached;
    // Only the column the pointer reached.
    const column = model.lines.filter(line => line.left < at.right && line.right > at.left).sort((a, b) => a.top - b.top);
    const beside = column.find(line => y >= line.top && y <= line.bottom);
    if (beside) return linePosition(textLayer, beside, x) ?? reached;
    if (event.clientY >= press.clientY) {
      const next = column.find(line => line.top > y);
      return next ? { page: reached.page, offset: next.items[0].start } : reached;
    }
    const last = column.filter(line => line.bottom < y).at(-1);
    return last ? { page: reached.page, offset: last.items[last.items.length - 1].end } : reached;
  }

  /** True once a selection is under way. */
  function startFromBlank(event) {
    if (!(event.buttons & 1)) {
      waiting = null;
      return false;
    }
    const reached = getTextPositionFromPoint(event);
    if (!reached) return false;
    const anchor = anchorFromBlank(waiting, reached, event);
    waiting = null;
    state.set("activeSelectionDrag", { anchor, focus: reached });
    state.set("customSelection", { anchor, focus: reached });
    state.set("selectionComplete", false);
    state.set("toolbarDismissed", false);
    clearNativeSelection();
    event.target?.setPointerCapture?.(event.pointerId);
    window.focus();
    return true;
  }

  function installTextSelectionGuards() {
    const pointerStartEvent = window.PointerEvent ? "pointerdown" : "mousedown";
    const pointerMoveEvent = window.PointerEvent ? "pointermove" : "mousemove";
    const pointerEndEvent = window.PointerEvent ? "pointerup" : "mouseup";

    document.addEventListener(
      pointerStartEvent,
      event => {
        if (event.button !== 0) {
          return;
        }

        if (event.target?.closest?.(`#${SELECTION_TOOLBAR_ID}`)) {
          return;
        }

        const textLayer = getTextLayerFromTarget(event.target);
        if (!textLayer) {
          if (!event.target?.closest?.(`.${SELECTION_LAYER_CLASS}`)) {
            clearCustomSelection();
            waitForText(event);
          }
          return;
        }

        // Touch: let the finger scroll; a long press (without moving) selects
        // the word under it and shows the actions.
        if (event.pointerType === "touch") {
          cancelLongPress();
          const startX = event.clientX;
          const startY = event.clientY;
          const snapshot = { clientX: startX, clientY: startY, target: event.target };
          longPress = {
            x: startX,
            y: startY,
            timer: setTimeout(() => {
              longPress = null;
              const point = getTextPositionFromPoint(snapshot);
              if (point) startGranularSelection(point, "word", { drag: false });
            }, LONG_PRESS_MS),
          };
          return;
        }

        const clicks = countClicks(event);
        const point = getTextPositionFromPoint(event, { allowLineClamp: clicks > 1 });
        if (!point) {
          clearCustomSelection();
          waitForText(event);
          stopSelectionEvent(event);
          return;
        }

        // Shift+click extends the current selection to the clicked point.
        const current = state.get("customSelection");
        if (event.shiftKey && current && clicks === 1) {
          state.set("activeSelectionDrag", { anchor: current.anchor, focus: point });
          state.set("selectionComplete", false);
          updateCustomSelection(point);
          event.target?.setPointerCapture?.(event.pointerId);
          stopSelectionEvent(event);
          window.focus();
          return;
        }

        if (clicks > 1) {
          // Double click: word; triple click: sentence. Dragging afterwards
          // extends by whole words/sentences.
          if (!startGranularSelection(point, clicks === 2 ? "word" : "sentence")) clearCustomSelection();
          event.target?.setPointerCapture?.(event.pointerId);
          stopSelectionEvent(event);
          window.focus();
          return;
        }

        state.set("activeSelectionDrag", {
          anchor: point,
          focus: point,
        });
        state.set("customSelection", { anchor: point, focus: point });
        state.set("selectionComplete", false);
        state.set("toolbarDismissed", false);

        clearNativeSelection();
        clearSelectionOverlays();
        clearSelectionToolbar();
        state.set("selectedTextForClipboard", "");
        state.set("currentSelectionPayload", null);
        event.target?.setPointerCapture?.(event.pointerId);
        stopSelectionEvent(event);
        // preventDefault keeps focus where it was (often the host app), so
        // take it explicitly: the one-key note actions need it.
        window.focus();
      },
      true,
    );

    document.addEventListener(
      pointerMoveEvent,
      event => {
        if (longPress && Math.hypot(event.clientX - longPress.x, event.clientY - longPress.y) > LONG_PRESS_TOLERANCE) {
          cancelLongPress();
        }
        if (waiting && !startFromBlank(event)) return;
        if (!state.get("activeSelectionDrag")) {
          return;
        }

        const point = getTextPositionFromPoint(event, { allowLineClamp: true });
        if (point) {
          updateCustomSelection(point);
        }

        stopSelectionEvent(event);
      },
      true,
    );

    document.addEventListener(
      pointerEndEvent,
      event => {
        cancelLongPress();
        waiting = null;
        if (!state.get("activeSelectionDrag")) {
          return;
        }

        const drag = state.get("activeSelectionDrag");
        const finalPoint = drag.granularity ? null : getTextPositionFromPoint(event, { allowLineClamp: true });
        if (finalPoint) updateCustomSelection(finalPoint);
        // A real drag is not the first click of a double click.
        const selection = state.get("customSelection");
        if (!drag.granularity && selection && comparePositions(selection.anchor, selection.focus) !== 0) {
          lastPointerDown.count = 0;
        }
        state.set("activeSelectionDrag", null);
        state.set("selectionComplete", true);
        state.set("toolbarDismissed", false);
        scheduleCustomSelectionRender();
        stopSelectionEvent(event);
      },
      true,
    );

    document.addEventListener(
      "dblclick",
      event => {
        // Handled on pointerdown (click counting); keep PDF.js from acting on it.
        if (getTextLayerFromTarget(event.target)) stopSelectionEvent(event);
      },
      true,
    );

    document.addEventListener(
      "copy",
      event => {
        if (!state.get("selectedTextForClipboard")) {
          return;
        }

        event.clipboardData?.setData("text/plain", state.get("selectedTextForClipboard"));
        stopSelectionEvent(event);
      },
      true,
    );

    document.addEventListener(
      "selectionchange",
      () => {
        if (state.get("activeSelectionDrag")) {
          clearNativeSelection();
        }
      },
      true,
    );

    document.addEventListener(
      "keydown",
      event => {
        if (event.key === "Escape" && state.get("customSelection")) {
          clearCustomSelection();
          return;
        }
        if (event.shiftKey && state.get("customSelection") && extendSelectionWithKey(event)) {
          stopSelectionEvent(event);
          return;
        }
        // One-key note actions while a selection is shown: H highlight,
        // N note, A add to the note open in the Caderno.
        if (event.ctrlKey || event.metaKey || event.altKey || !state.get("currentSelectionPayload")) return;
        if (!document.getElementById(SELECTION_TOOLBAR_ID)) return;
        const key = event.key.toLowerCase();
        if (noteContext.readOnly && ["h", "n", "a"].includes(key)) return;
        if (key === "h") emitNoteAction("highlight", noteContext.lastColor);
        else if (key === "n") emitNoteAction("note");
        else if (key === "a" && noteContext.attachTitle) emitNoteAction("attach");
        else if (key === "t" && noteContext.translate) emitNoteAction("translate");
        else return;
        stopSelectionEvent(event);
      },
      true,
    );

    window.addEventListener(
      "blur",
      () => {
        cancelLongPress();
        waiting = null;
        if (!state.get("activeSelectionDrag")) return;
        state.set("activeSelectionDrag", null);
        state.set("selectionComplete", Boolean(state.get("customSelection")));
        scheduleCustomSelectionRender();
      },
      true,
    );
  }

  // --- Keyboard extension (Shift+arrows, Shift+Home/End) -------------------

  function caretX(textLayer, model, offset) {
    const item = model.items.find(candidate => offset >= candidate.start && offset <= candidate.end && candidate.node);
    if (!item) return null;
    const local = offset - item.start;
    const range = document.createRange();
    if (local < item.text.length) {
      range.setStart(item.node, local);
      range.setEnd(item.node, local + 1);
      const rect = range.getBoundingClientRect();
      return { item, x: rect.left - model.bounds.left };
    }
    range.setStart(item.node, Math.max(0, local - 1));
    range.setEnd(item.node, local);
    const rect = range.getBoundingClientRect();
    return { item, x: rect.right - model.bounds.left };
  }

  function movePosition(position, key, byWord) {
    const textLayer = getTextLayerForPage(position.page);
    if (!textLayer) return null;
    const model = getTextLayerModel(textLayer);
    const text = model.text;
    const isWord = char => /[\p{L}\p{N}'’-]/u.test(char ?? "");
    let offset = position.offset;

    if (key === "ArrowRight" || key === "ArrowLeft") {
      const step = key === "ArrowRight" ? 1 : -1;
      if (byWord) {
        if (step > 0) {
          while (offset < text.length && !isWord(text[offset])) offset += 1;
          while (offset < text.length && isWord(text[offset])) offset += 1;
        } else {
          while (offset > 0 && !isWord(text[offset - 1])) offset -= 1;
          while (offset > 0 && isWord(text[offset - 1])) offset -= 1;
        }
      } else {
        offset += step;
      }
      if (offset < 0) {
        const previous = getTextLayerForPage(position.page - 1);
        return previous ? { page: position.page - 1, offset: getTextLayerModel(previous).textLength } : { page: position.page, offset: 0 };
      }
      if (offset > model.textLength) {
        return getTextLayerForPage(position.page + 1) ? { page: position.page + 1, offset: 0 } : { page: position.page, offset: model.textLength };
      }
      return { page: position.page, offset };
    }

    const caret = caretX(textLayer, model, offset);
    const lineIndex = caret?.item.lineIndex ?? -1;
    const line = model.lines[lineIndex];
    if (key === "Home" || key === "End") {
      if (!line) return position;
      return { page: position.page, offset: key === "Home" ? line.items[0].start : line.items[line.items.length - 1].end };
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      if (!caret || !line) return position;
      const target = model.lines[lineIndex + (key === "ArrowDown" ? 1 : -1)];
      if (!target) {
        return key === "ArrowDown" ? { page: position.page, offset: model.textLength } : { page: position.page, offset: 0 };
      }
      return linePosition(textLayer, target, caret.x) ?? position;
    }
    return null;
  }

  function extendSelectionWithKey(event) {
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return false;
    const selection = state.get("customSelection");
    const focus = movePosition(selection.focus, event.key, event.ctrlKey || event.altKey || event.metaKey);
    if (!focus) return false;
    state.set("activeSelectionDrag", null);
    state.set("customSelection", { anchor: selection.anchor, focus });
    state.set("selectionComplete", true);
    scheduleCustomSelectionRender();
    return true;
  }

  installTextSelectionGuards();
  const viewport = document.getElementById("viewerContainer");
  viewport?.addEventListener("scroll", () => {
    if (!document.getElementById(SELECTION_TOOLBAR_ID)) return;
    state.set("toolbarDismissed", true);
    clearSelectionToolbar();
  }, { passive: true });
  window.addEventListener("resize", () => {
    modelCache = new WeakMap();
    scheduleCustomSelectionRender();
  });
  onViewerBooted(app => {
    const invalidateAll = () => {
      modelCache = new WeakMap();
      scheduleCustomSelectionRender();
    };
    for (const event of ["scalechanging", "rotationchanging"]) {
      app.eventBus?.on?.(event, invalidateAll);
    }
    // A page (re)render only invalidates that page's text geometry.
    for (const event of ["pagerendered", "textlayerrendered"]) {
      app.eventBus?.on?.(event, evt => {
        const layer = evt?.pageNumber ? getTextLayerForPage(evt.pageNumber) : null;
        if (layer) modelCache.delete(layer);
        else modelCache = new WeakMap();
        scheduleCustomSelectionRender();
      });
    }
    app.eventBus?.on?.("documentloaded", clearCustomSelection);
  });
}
