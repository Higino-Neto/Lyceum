// The viewer's side of the reader bar, which the host draws: runs its actions,
// tells it where the reader is, searches, and draws the preview of the page
// being typed. Uses the open document; never moves the reading position itself.
import {
  CMD_FIND,
  CMD_PREVIEW_PAGE,
  CMD_SET_CHROME,
  CMD_SET_PAPER,
  CMD_VIEWER_ACTION,
  EVT_BAR_KEY,
  EVT_BAR_STATE,
  EVT_FIND_STATE,
  EVT_PAGE_PREVIEW,
  isFindRequest,
  isPdfPaper,
  isViewerActionCommand,
} from "../../lyceum-core.mjs";

const PREVIEW_WIDTH = 400;
const PREVIEW_CACHE = 24;
const SPREAD_NONE = 0;
const SPREAD_EVEN = 2; // The cover alone, then pairs, as in a printed book.
const EDITOR_NONE = 0; // AnnotationEditorType.NONE
/** AnnotationEditorParamsType of the colour of each tool, and its field in the strip. */
const INK_FIELDS = [[12, "editorFreeTextColor"], [21, "editorInkColor"]];
const FIRST_INK = "#1d1d20";
const FIND_STATUS = ["found", "missing", "found", "searching"]; // PDF.js FindState

export function installHostBarFeature({ bus, facade, app }) {
  if (!app?.eventBus || app.__lyceumHostBarInstalled) return;
  app.__lyceumHostBarInstalled = true;
  const viewer = app.pdfViewer;

  // --- Where the reader is ---------------------------------------------------
  let sent = "";
  function sendState(force = false) {
    const total = facade.readPageCount(app);
    if (!total) return;
    const preset = viewer.currentScaleValue;
    const bar = {
      page: Math.max(1, Math.round(facade.readCurrentPage(app))),
      label: viewer.currentPageLabel ?? null,
      total,
      scale: viewer.currentScale,
      fit: preset === "page-width" ? "width" : preset === "page-fit" ? "page" : null,
      spread: viewer.spreadMode !== SPREAD_NONE,
      modified: Boolean(app._annotationStorageModified),
    };
    const key = JSON.stringify(bar);
    if (!force && key === sent) return;
    sent = key;
    bus.emit(EVT_BAR_STATE, { bar });
  }
  for (const name of [
    "pagechanging", "scalechanging", "spreadmodechanged", "updateviewarea",
    "pagesloaded", "pagerendered", "annotationeditorstateschanged",
  ]) app.eventBus.on(name, () => sendState());

  // --- Preview of a page -----------------------------------------------------
  const previews = new Map();
  let previewDocument = null;
  let previewTask = null;
  let previewId = 0;

  async function drawPreview(number, id) {
    const pdfDocument = app.pdfDocument;
    if (previewDocument !== pdfDocument) {
      previews.clear();
      previewDocument = pdfDocument;
    }
    const key = `${number}:${viewer.pagesRotation}`;
    if (previews.has(key)) return previews.get(key);
    const page = await pdfDocument.getPage(number);
    if (id !== previewId) return null;
    const rotation = (page.rotate + viewer.pagesRotation) % 360;
    const natural = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: PREVIEW_WIDTH / Math.max(natural.width, natural.height / 1.5), rotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    previewTask = page.render({ canvasContext: canvas.getContext("2d"), viewport });
    await previewTask.promise;
    const image = canvas.toDataURL("image/jpeg", 0.85);
    if (previewDocument === pdfDocument) {
      previews.set(key, image);
      if (previews.size > PREVIEW_CACHE) previews.delete(previews.keys().next().value);
    }
    return image;
  }

  bus.onCommand(CMD_PREVIEW_PAGE, async data => {
    if (!Number.isInteger(data.id) || typeof data.text !== "string") return;
    const id = previewId = data.id;
    previewTask?.cancel();
    previewTask = null;
    const page = facade.resolvePageText(app, data.text);
    let image = null;
    if (page) {
      try {
        image = await drawPreview(page, id);
      } catch {
        // Cancelled by a newer page, or a page that cannot be drawn.
      }
    }
    if (id !== previewId) return;
    bus.emit(EVT_PAGE_PREVIEW, { preview: { id, page, label: page ? facade.readPageLabels(app)?.[page - 1] ?? null : null, image } });
  });

  // --- Search ----------------------------------------------------------------
  let count = { current: 0, total: 0 };
  let status = "found";
  const sendFind = () => bus.emit(EVT_FIND_STATE, { find: { ...count, status } });
  app.eventBus.on("updatefindmatchescount", ({ matchesCount }) => {
    count = { current: matchesCount?.current ?? 0, total: matchesCount?.total ?? 0 };
    sendFind();
  });
  app.eventBus.on("updatefindcontrolstate", ({ state, matchesCount }) => {
    if (matchesCount) count = { current: matchesCount.current ?? 0, total: matchesCount.total ?? 0 };
    status = FIND_STATUS[state] ?? "found";
    sendFind();
  });
  bus.onCommand(CMD_FIND, data => {
    if (data.close === true) {
      app.eventBus.dispatch("findbarclose", { source: app });
      return;
    }
    if (!isFindRequest(data)) return;
    app.eventBus.dispatch("find", {
      source: app,
      type: data.step ? "again" : "",
      query: data.query,
      caseSensitive: data.matchCase,
      entireWord: data.wholeWord,
      highlightAll: true,
      findPrevious: data.step === "previous",
      matchDiacritics: false,
    });
  });

  // --- Paper -------------------------------------------------------------------
  bus.onCommand(CMD_SET_PAPER, data => {
    if (!isPdfPaper(data)) return;
    const root = document.documentElement;
    if (data.color) root.dataset.lyceumPaper = data.dark ? "dark" : "light";
    else delete root.dataset.lyceumPaper;
    root.style.setProperty("--lyceum-paper", data.color ?? "#ffffff");
  });

  // --- Actions ---------------------------------------------------------------
  const setEditor = mode => app.eventBus.dispatch("switchannotationeditormode", { source: app, mode });
  // PDF.js starts from the colour of the interface's text: white, on white paper,
  // in the dark theme. The colour picked by the reader is then left alone.
  let inked = null;
  bus.onCommand(CMD_SET_CHROME, data => {
    if (data.hidden !== false || !app.pdfDocument || inked === app.pdfDocument) return;
    inked = app.pdfDocument;
    for (const [type, field] of INK_FIELDS) {
      const input = document.getElementById(field);
      if (input) input.value = FIRST_INK;
      app.eventBus.dispatch("switchannotationeditorparams", { source: app, type, value: FIRST_INK });
    }
  });
  const actions = {
    "zoom-in": () => app.zoomIn(),
    "zoom-out": () => app.zoomOut(),
    "fit-width": () => { viewer.currentScaleValue = "page-width"; },
    "fit-page": () => { viewer.currentScaleValue = "page-fit"; },
    spread: () => { viewer.spreadMode = viewer.spreadMode === SPREAD_NONE ? SPREAD_EVEN : SPREAD_NONE; },
    rotate: () => app.rotatePages(90),
    // Never writes over the book: the copy is saved where the reader chooses.
    save: () => app.downloadOrSave(),
    "edit-off": () => setEditor(EDITOR_NONE),
    info: () => app.pdfDocumentProperties?.open(),
  };
  bus.onCommand(CMD_VIEWER_ACTION, async data => {
    if (!isViewerActionCommand(data) || !app.pdfDocument) return;
    await actions[data.action]?.(); // "go" and "riffle" belong to the book edge.
    sendState(true);
  });

  // --- Keys of the bar pressed on the page -------------------------------------
  // PDF.js would open its own (hidden) search field and page box.
  window.addEventListener("keydown", event => {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    let name = null;
    if (command && !event.altKey && !event.shiftKey && key === "f") name = "find";
    else if (command && event.altKey && key === "g") name = "page";
    else if (key === "escape" && !document.querySelector("dialog[open]")) name = "escape";
    if (!name) return;
    if (name !== "escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    bus.emit(EVT_BAR_KEY, { key: name });
  }, true);

  sendState(true);
}
