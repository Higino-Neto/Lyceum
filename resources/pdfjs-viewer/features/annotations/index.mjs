// Note highlights: receives highlight models from the host and paints them on
// the pages (coloured passages plus a marker in the margin for notes with
// text), re-rendering when the viewer changes scale, renders pages or
// initializes. A click on a passage or a marker opens its note in the host.
import { CMD_FLASH_NOTE, CMD_SET_HIGHLIGHTS, EVT_NOTE_ACTIVATE } from "../../lyceum-core.mjs";
import { findPassageRects } from "./passages.mjs";

const HIGHLIGHT_LAYER_CLASS = "lyceumKeyConceptHighlightLayer";
const HIGHLIGHT_RECT_CLASS = "lyceumKeyConceptHighlightRect";
const MARKER_CLASS = "lyceumNoteMarker";
const FLASH_CLASS = "lyceumNoteFlash";
const HIGHLIGHTS_KEY = "keyConceptHighlights";
const TAP_TOLERANCE = 4;

let sharedInstalled = false;

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

function rectOf(element) {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}

export function installAnnotationsFeature({ bus, state, app = null }) {
  function clearHighlightLayers() {
    for (const layer of document.querySelectorAll(`.${HIGHLIGHT_LAYER_CLASS}`)) {
      layer.remove();
    }
  }

  function getOrCreateHighlightLayer(pageElement) {
    let layer = pageElement.querySelector(`:scope > .${HIGHLIGHT_LAYER_CLASS}`);
    if (!layer) {
      layer = document.createElement("div");
      layer.className = HIGHLIGHT_LAYER_CLASS;
      pageElement.append(layer);
    }
    // Highlight rects are stored as fractions of the page's border box
    // (getBoundingClientRect at selection time), while an absolutely
    // positioned child starts inside the border (9px in PDF.js). Cover the
    // border box so stored passages land exactly on their text.
    const top = pageElement.clientTop || 0;
    const left = pageElement.clientLeft || 0;
    const right = Math.max(0, pageElement.offsetWidth - pageElement.clientWidth - left);
    const bottom = Math.max(0, pageElement.offsetHeight - pageElement.clientHeight - top);
    layer.style.inset = `${-top}px ${-right}px ${-bottom}px ${-left}px`;
    return layer;
  }

  function render() {
    clearHighlightLayers();

    const highlights = Array.isArray(state.get(HIGHLIGHTS_KEY)) ? state.get(HIGHLIGHTS_KEY) : [];
    for (const item of highlights) {
      const rects = item?.find ? findPassageRects(item) : Array.isArray(item?.rects) ? item.rects : [];
      let markerPlaced = false;
      for (const rect of rects) {
        const page = Number(rect?.page);
        const pageElement = Number.isFinite(page)
          ? document.querySelector(`.page[data-page-number="${Math.round(page)}"]`)
          : null;
        if (!pageElement) {
          continue;
        }

        const layer = getOrCreateHighlightLayer(pageElement);
        const highlightRect = document.createElement("div");
        highlightRect.className = HIGHLIGHT_RECT_CLASS;
        highlightRect.title = item.title || "";
        highlightRect.dataset.noteId = item.id || "";
        highlightRect.style.left = `${clamp01(rect.left) * 100}%`;
        highlightRect.style.top = `${clamp01(rect.top) * 100}%`;
        highlightRect.style.width = `${clamp01(rect.width) * 100}%`;
        highlightRect.style.height = `${clamp01(rect.height) * 100}%`;
        if (typeof item.fill === "string") highlightRect.style.background = item.fill;
        layer.append(highlightRect);

        if (item.marker && !markerPlaced) {
          markerPlaced = true;
          const marker = document.createElement("button");
          marker.type = "button";
          marker.className = MARKER_CLASS;
          marker.dataset.noteId = item.id || "";
          marker.title = item.title || "";
          marker.setAttribute("aria-label", item.title || "Note");
          marker.style.top = `${clamp01(rect.top) * 100}%`;
          // Always the left margin: predictable, and still visible when a
          // split pane is narrower than the page.
          marker.dataset.side = "left";
          if (typeof item.swatch === "string") marker.style.setProperty("--lyceum-note-swatch", item.swatch);
          marker.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            bus.emit(EVT_NOTE_ACTIVATE, { noteId: item.id, rect: rectOf(marker) });
          });
          layer.append(marker);
        }
      }
    }
  }

  function flash(noteId, attempt = 0) {
    const rects = Array.from(document.querySelectorAll(`.${HIGHLIGHT_RECT_CLASS}[data-note-id="${CSS.escape(noteId)}"]`));
    if (rects.length === 0) {
      // The page may still be rendering after navigation.
      if (attempt < 20) window.setTimeout(() => flash(noteId, attempt + 1), 120);
      return;
    }
    rects[0].scrollIntoView({ block: "center", behavior: attempt === 0 ? "smooth" : "auto" });
    for (const rect of rects) {
      rect.classList.remove(FLASH_CLASS);
      void rect.offsetWidth;
      rect.classList.add(FLASH_CLASS);
      window.setTimeout(() => rect.classList.remove(FLASH_CLASS), 1800);
    }
  }

  if (!sharedInstalled) {
    sharedInstalled = true;
    bus.onCommand(CMD_SET_HIGHLIGHTS, data => {
      state.set(HIGHLIGHTS_KEY, Array.isArray(data.highlights) ? data.highlights : []);
      render();
    });
    bus.onCommand(CMD_FLASH_NOTE, data => {
      if (typeof data?.noteId === "string" && data.noteId) flash(data.noteId);
    });

    // A tap (no drag) on a highlighted passage opens its note. Listening on
    // the window in the capture phase runs before the selection guards.
    let downPoint = null;
    window.addEventListener("pointerdown", event => {
      downPoint = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    }, true);
    window.addEventListener("pointerup", event => {
      const start = downPoint;
      downPoint = null;
      if (!start || Math.abs(event.clientX - start.x) > TAP_TOLERANCE || Math.abs(event.clientY - start.y) > TAP_TOLERANCE) return;
      if (event.target?.closest?.(`.${MARKER_CLASS}, #lyceumSelectionToolbar`)) return;
      const hit = Array.from(document.querySelectorAll(`.${HIGHLIGHT_RECT_CLASS}`)).find(element => {
        const box = element.getBoundingClientRect();
        return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      });
      if (hit?.dataset.noteId) {
        bus.emit(EVT_NOTE_ACTIVATE, { noteId: hit.dataset.noteId, rect: rectOf(hit) });
      }
    }, true);
  }

  if (app?.eventBus && !app.__lyceumHighlightEventsInstalled) {
    app.__lyceumHighlightEventsInstalled = true;
    app.eventBus.on?.("pagerendered", render);
    // Passages of books set as pages are found in the text itself.
    app.eventBus.on?.("textlayerrendered", () => {
      if (document.documentElement.dataset.lyceumPages) render();
    });
    app.eventBus.on?.("scalechanging", render);
    app.eventBus.on?.("pagesinit", render);
  }

  return { render, flash: noteId => flash(noteId) };
}
