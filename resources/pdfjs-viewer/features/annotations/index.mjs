// Note highlights: receives highlight models from the host and paints them on
// the pages (coloured passages plus a marker in the margin for notes with
// text), re-rendering when the viewer changes scale, renders pages or
// initializes. A click on a passage or a marker opens its note in the host.
import { CMD_FLASH_NOTE, CMD_SET_ACTIVE_NOTE, CMD_SET_HIGHLIGHTS, EVT_NOTE_ACTIVATE, EVT_NOTE_DISMISS } from "../../lyceum-core.mjs";
import { outlinePaths } from "./ring.mjs";
import { findPassageRects } from "./passages.mjs";

const HIGHLIGHT_LAYER_CLASS = "lyceumKeyConceptHighlightLayer";
const HIGHLIGHT_RECT_CLASS = "lyceumKeyConceptHighlightRect";
const MARKER_CLASS = "lyceumNoteMarker";
const RING_CLASS = "lyceumNoteRing";
const FLASH_CLASS = "lyceumNoteFlash";
const HIGHLIGHTS_KEY = "keyConceptHighlights";
const TAP_TOLERANCE = 4;

let sharedInstalled = false;
/** Notes with a ring: the one that is open and the one under the pointer. */
const ringed = { active: null, hover: null };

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

  function drawRings() {
    for (const ring of document.querySelectorAll(`.${RING_CLASS}`)) ring.remove();
    for (const noteId of new Set([ringed.active, ringed.hover].filter(Boolean))) {
      for (const layer of document.querySelectorAll(`.${HIGHLIGHT_LAYER_CLASS}`)) {
        const rects = Array.from(layer.querySelectorAll(`.${HIGHLIGHT_RECT_CLASS}[data-note-id="${CSS.escape(noteId)}"]`));
        if (rects.length === 0) continue;
        const ring = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        ring.setAttribute("class", RING_CLASS);
        ring.style.setProperty("--lyceum-note-swatch", rects[0].dataset.swatch || "");
        for (const path of outlinePaths(rects.map(({ offsetLeft: left, offsetTop: top, offsetWidth, offsetHeight }) =>
          ({ left, top, right: left + offsetWidth, bottom: top + offsetHeight })))) {
          const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
          line.setAttribute("d", path);
          ring.append(line);
        }
        layer.append(ring);
      }
    }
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
        highlightRect.dataset.noteId = item.id || "";
        if (typeof item.swatch === "string") highlightRect.dataset.swatch = item.swatch;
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
    drawRings();
  }

  function highlightAt({ clientX, clientY }) {
    return Array.from(document.querySelectorAll(`.${HIGHLIGHT_RECT_CLASS}`)).find(element => {
      const box = element.getBoundingClientRect();
      return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
    });
  }

  function setRinged(change) {
    if (Object.entries(change).every(([key, value]) => ringed[key] === value)) return;
    Object.assign(ringed, change);
    document.documentElement.toggleAttribute("data-lyceum-over-note", Boolean(ringed.hover));
    drawRings();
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

    bus.onCommand(CMD_SET_ACTIVE_NOTE, data => {
      setRinged({ active: typeof data?.noteId === "string" ? data.noteId : null });
    });
    let looking = 0;
    window.addEventListener("pointermove", event => {
      if (event.pointerType === "touch" || looking) return;
      looking = requestAnimationFrame(() => {
        looking = 0;
        const free = event.buttons === 0 && !event.target?.closest?.("#lyceumSelectionToolbar, dialog");
        setRinged({ hover: free ? highlightAt(event)?.dataset.noteId || null : null });
      });
    }, { capture: true, passive: true });
    document.documentElement.addEventListener("pointerleave", () => setRinged({ hover: null }));

    // A tap (no drag) on a highlighted passage opens its note. Listening on
    // the window in the capture phase runs before the selection guards.
    let downPoint = null;
    window.addEventListener("pointerdown", event => {
      if (ringed.active) {
        setRinged({ active: null });
        bus.emit(EVT_NOTE_DISMISS, {});
      }
      downPoint = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    }, true);
    window.addEventListener("pointerup", event => {
      const start = downPoint;
      downPoint = null;
      if (!start || Math.abs(event.clientX - start.x) > TAP_TOLERANCE || Math.abs(event.clientY - start.y) > TAP_TOLERANCE) return;
      if (event.target?.closest?.(`.${MARKER_CLASS}, #lyceumSelectionToolbar`)) return;
      const hit = highlightAt(event);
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
