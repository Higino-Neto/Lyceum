// Books that are not PDFs: their pages are set again (by the host's engine) when
// the reader changes the text size, the font, the margins or the paper. This
// feature owns the "Aa" button, tells the host which line is being read and
// swaps one document for the next while the sheet stays where it is.
import {
  CMD_SET_LOOK_STATE,
  CMD_SHOW_SPOT,
  CMD_SWAP_PAGES,
  EVT_PAGES_SWAPPED,
  EVT_READING_SPOT,
  EVT_TOGGLE_LOOK,
  isPdfSpot,
  isPdfSwapPages,
  scrollToKeepLine,
} from "../../lyceum-core.mjs";

const BUTTON_ID = "lyceumLookToggleButton";
/** Where the eyes are taken to be, as a share of the height of the view. */
const READING_LINE = 0.25;
/** Zoom of a book never opened before: letters of a comfortable size. */
const FIRST_SCALE = 1.35;
const RENDERED = 3; // RenderingStates.FINISHED
const FADE_MS = 110;

export function installPagesFeature({ bus, facade, app }) {
  if (!app?.eventBus || app.__lyceumPagesInstalled) return;
  app.__lyceumPagesInstalled = true;

  const viewer = app.pdfViewer;
  const container = facade.getViewerContainer(app);
  let active = false;
  let generation = 0;
  let swapping = false;
  let worker = null;
  // Where the last programmatic move left the view: until the reader moves it,
  // the place being read is the one the host already knows.
  let settled = null;
  let spotTimer = 0;

  const pageBox = view => {
    const rect = view.div.getBoundingClientRect();
    return { top: rect.top + view.div.clientTop, left: rect.left + view.div.clientLeft };
  };
  const pointsToPixels = view => view.viewport.scale;

  // --- The Aa button ---------------------------------------------------------
  function updateButton({ open, label }) {
    let button = document.getElementById(BUTTON_ID);
    if (!button) {
      const reference = document.getElementById("lyceumAnnotationToggleButton") ?? document.getElementById("sidebarToggleButton");
      if (!reference) return;
      button = document.createElement("button");
      button.id = BUTTON_ID;
      button.type = "button";
      button.className = "toolbarButton lyceumLookToggle";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        const { left, top, width, height } = button.getBoundingClientRect();
        bus.emit(EVT_TOGGLE_LOOK, { rect: { left, top, width, height } });
      }, true);
      reference.after(button);
    }
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("toggled", open);
  }

  // --- The line being read ---------------------------------------------------
  function readingSpot() {
    const views = viewer._getVisiblePages()?.views ?? [];
    if (!views.length) return null;
    const bounds = container.getBoundingClientRect();
    const eyes = bounds.top + bounds.height * READING_LINE;
    const view = (views.find(entry => entry.view.div.getBoundingClientRect().bottom > eyes) ?? views.at(-1)).view;
    const top = Math.max(0, (eyes - pageBox(view).top) / pointsToPixels(view));
    return { page: view.id, top, bottom: top };
  }

  const moved = () => !settled || Math.abs(container.scrollTop - settled.top) > 2 || viewer.currentScale !== settled.scale;
  const settle = () => { settled = { top: container.scrollTop, scale: viewer.currentScale }; };

  function announceSpot() {
    if (!active || swapping || !moved()) return;
    settled = null;
    const spot = readingSpot();
    if (spot) bus.emit(EVT_READING_SPOT, { spot });
  }

  function lineOnScreen(spot) {
    const view = viewer.getPageView(Math.min(spot.page, viewer.pagesCount) - 1);
    if (!view) return null;
    const { top } = pageBox(view);
    const origin = container.getBoundingClientRect().top;
    const scale = pointsToPixels(view);
    return { view, sheet: top - origin, top: top - origin + spot.top * scale, bottom: top - origin + spot.bottom * scale };
  }

  async function sizesKnown(pictures) {
    // Double pages of a comic have their own size, known once they load.
    if (pictures) await Promise.race([viewer.pagesPromise, new Promise(resolve => setTimeout(resolve, 3000))]);
  }

  bus.onCommand(CMD_SHOW_SPOT, async data => {
    if (!isPdfSpot(data.spot)) return;
    if (Number.isFinite(data.scale) && data.scale > 0) {
      viewer.currentScaleValue = String(data.scale);
    } else {
      viewer.currentScaleValue = "page-width";
      if (viewer.currentScale > FIRST_SCALE) viewer.currentScaleValue = String(FIRST_SCALE);
    }
    await sizesKnown(data.pictures);
    const line = lineOnScreen(data.spot);
    if (!line) return;
    container.scrollTop += data.spot.top > 0 ? line.top - container.clientHeight * READING_LINE : line.sheet - 8;
    viewer.update();
    settle();
  });

  // --- Swapping the pages ----------------------------------------------------
  /** A still picture of what is on screen, over the viewer while it changes. */
  function freeze() {
    const ratio = window.devicePixelRatio || 1;
    const bounds = container.getBoundingClientRect();
    const still = document.createElement("canvas");
    still.className = "lyceumPagesStill";
    still.width = Math.round(container.clientWidth * ratio);
    still.height = Math.round(container.clientHeight * ratio);
    Object.assign(still.style, {
      left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${container.clientWidth}px`, height: `${container.clientHeight}px`,
    });
    const context = still.getContext("2d");
    context.fillStyle = getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, still.width, still.height);
    context.scale(ratio, ratio);
    for (const { view } of viewer._getVisiblePages()?.views ?? []) {
      const box = pageBox(view);
      const [x, y] = [box.left - bounds.left, box.top - bounds.top];
      context.fillStyle = getComputedStyle(view.div).backgroundColor;
      context.fillRect(x, y, view.viewport.width, view.viewport.height);
      const canvas = view.div.querySelector("canvas");
      if (canvas?.width) context.drawImage(canvas, x, y, view.viewport.width, view.viewport.height);
    }
    return still;
  }

  function visiblePagesDrawn() {
    const views = viewer._getVisiblePages()?.views ?? [];
    return views.length > 0 && views.every(({ view }) => view.renderingState === RENDERED);
  }

  function drawn() {
    if (visiblePagesDrawn()) return Promise.resolve();
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        app.eventBus.off("pagerendered", check);
        resolve();
      };
      const check = () => { if (visiblePagesDrawn()) finish(); };
      const timer = setTimeout(finish, 1500);
      app.eventBus.on("pagerendered", check);
    });
  }

  function thaw(still) {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) { still.remove(); return; }
    still.style.transition = `opacity ${FADE_MS}ms linear`;
    still.style.opacity = "0";
    setTimeout(() => still.remove(), FADE_MS + 30);
  }

  function openDocument(url, pictures) {
    const lib = globalThis.pdfjsLib;
    worker ??= new lib.PDFWorker({ name: "lyceum-pages" });
    const options = globalThis.PDFViewerApplicationOptions?.getAll(0x04 /* OptionKind.API */) ?? {};
    return lib.getDocument({
      ...options, url, worker, rangeChunkSize: 1 << 18,
      // Only the pages on screen are read; those of a comic all are, for their sizes.
      disableAutoFetch: !pictures, disableStream: !pictures,
    });
  }

  function replaceDocument(task, pdfDocument) {
    const [scale, scrollMode, spreadMode] = [viewer.currentScaleValue || String(viewer.currentScale), viewer.scrollMode, viewer.spreadMode];
    // What PDFViewerApplication.close() does, without the parts that show.
    if (app.pdfThumbnailViewer) {
      // The native sidebar never opens here: no thumbnail for each page.
      app.pdfThumbnailViewer.setDocument(null);
      app.pdfThumbnailViewer = null;
    }
    viewer.setDocument(null);
    app.pdfLinkService.setDocument(null);
    app.pdfDocumentProperties?.setDocument(null);
    app.pdfOutlineViewer?.reset();
    app.pdfAttachmentViewer?.reset();
    app.pdfLayerViewer?.reset();
    app.isInitialViewSet = false;
    app.pdfLoadingTask = task;
    return new Promise(resolve => {
      const ready = () => {
        app.eventBus.off("pagesinit", ready);
        viewer.scrollMode = scrollMode;
        viewer.spreadMode = spreadMode;
        viewer.currentScaleValue = scale;
        resolve();
      };
      app.eventBus.on("pagesinit", ready);
      app.load(pdfDocument);
    });
  }

  let queue = Promise.resolve();
  async function swap(data, mine) {
    const task = openDocument(data.url, data.pictures === true);
    let pdfDocument;
    try {
      pdfDocument = await task.promise;
      // Parsed before the old page leaves the screen.
      await pdfDocument.getPage(Math.min(data.spot.page, pdfDocument.numPages));
    } catch (error) {
      await task.destroy();
      if (mine === generation) {
        console.warn("[lyceum-pages] the new pages did not open:", error);
        bus.emit(EVT_PAGES_SWAPPED, { url: data.url, failed: true });
      }
      return;
    }
    if (mine !== generation) { await task.destroy(); return; }

    swapping = true;
    const old = app.pdfLoadingTask;
    const before = data.from && isPdfSpot(data.from) ? lineOnScreen(data.from) : null;
    const [sheet, left] = [before?.sheet ?? null, container.scrollLeft];
    const still = freeze();
    document.body.append(still);
    try {
      await replaceDocument(task, pdfDocument);
      viewer.viewer.style.setProperty("--page-bg-color", data.paper);
      await sizesKnown(data.pictures);
      const line = lineOnScreen(data.spot);
      if (line) {
        // The new sheet goes exactly where the old one was, and moves only if
        // the line being read would be out of sight.
        const offset = sheet === null ? 0 : line.sheet - sheet;
        const moved = { top: line.top - offset, bottom: line.bottom - offset };
        container.scrollTop += offset + scrollToKeepLine(moved, container.clientHeight);
        container.scrollLeft = left;
      }
      viewer.update();
      await drawn();
    } finally {
      thaw(still);
      settle();
      swapping = false;
      bus.emit(EVT_PAGES_SWAPPED, { url: data.url });
      void old?.destroy();
    }
  }

  bus.onCommand(CMD_SWAP_PAGES, data => {
    if (!isPdfSwapPages(data)) return;
    const mine = ++generation;
    // One at a time; those that a newer one replaced are skipped.
    queue = queue.then(() => (mine === generation ? swap(data, mine) : undefined))
      .catch(error => console.warn("[lyceum-pages] swap failed:", error));
  });

  bus.onCommand(CMD_SET_LOOK_STATE, data => {
    active = true;
    // Pages seen before in another look must not bring back their own position.
    globalThis.PDFViewerApplicationOptions?.set("viewOnLoad", 1 /* ViewOnLoad.INITIAL */);
    document.documentElement.dataset.lyceumPages = "true";
    updateButton({ open: data.open === true, label: typeof data.label === "string" ? data.label : "Aa" });
    if (typeof data.paper === "string" && !swapping) viewer.viewer.style.setProperty("--page-bg-color", data.paper);
  });

  const scheduleSpot = () => {
    if (!active) return;
    clearTimeout(spotTimer);
    spotTimer = setTimeout(announceSpot, 120);
  };
  app.eventBus.on("updateviewarea", scheduleSpot);
  container.addEventListener("scroll", scheduleSpot, { passive: true });
}
