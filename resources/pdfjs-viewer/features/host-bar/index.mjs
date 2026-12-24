// The viewer's side of the reader bar, which the host draws: runs its actions,
// tells it where the reader is, searches, and draws the preview of the page
// being typed. Uses the open document; never moves the reading position itself.
import {
  CMD_FIND,
  CMD_PREVIEW_PAGE,
  CMD_EDIT,
  CMD_SET_PAPER,
  CMD_VIEWER_ACTION,
  EVT_BAR_KEY,
  EVT_BAR_STATE,
  EVT_EDIT_STATE,
  EVT_FIND_STATE,
  EVT_PAGE_PREVIEW,
  EVT_POINTER_INSIDE,
  isEditCommand,
  isFindRequest,
  isPdfPaper,
  isViewerActionCommand,
} from "../../lyceum-core.mjs";

const PREVIEW_WIDTH = 400;
const PREVIEW_CACHE = 24;
const POINTER_EVERY_MS = 200;
const SPREAD_NONE = 0;
const SPREAD_EVEN = 2; // The cover alone, then pairs, as in a printed book.
/** AnnotationEditorType of each tool. */
const EDIT_MODES = { text: 3, image: 13, draw: 15 };
const EDITOR_NONE = 0;
/** AnnotationEditorParamsType: of the text, then of the pen. */
const COLOR_PARAMS = [12, 21];
const TEXT_SIZE_PARAM = 11;
const THICKNESS_PARAM = 22;
const FIND_STATUS = ["found", "missing", "found", "searching"]; // PDF.js FindState

export function installHostBarFeature({ bus, facade, app }) {
  if (!app?.eventBus || app.__lyceumHostBarInstalled) return;
  app.__lyceumHostBarInstalled = true;
  const viewer = app.pdfViewer;

  // The paper an earlier copy printed in this file, a layer of the document.
  let printed = null;
  let showPrinted = true;
  async function applyPrinted(force = false) {
    const pdfDocument = app.pdfDocument;
    const layers = await viewer.optionalContentConfigPromise;
    if (!layers || pdfDocument !== app.pdfDocument) return;
    const found = Object.entries(layers.getGroups() ?? {}).flatMap(([id, group]) => {
      const color = /^Lyceum paper (#[0-9a-f]{6})$/i.exec(group.name ?? "")?.[1];
      return color ? [{ id, color: color.toLowerCase(), visible: group.visible }] : [];
    }).at(-1) ?? null;
    const changed = found?.color !== printed?.color;
    printed = found;
    if (found && (force || found.visible !== showPrinted)) {
      layers.setVisibility(found.id, showPrinted);
      previews.clear();
      viewer.optionalContentConfigPromise = Promise.resolve(layers);
    }
    if (changed) sendState();
  }
  app.eventBus.on("pagesinit", () => void applyPrinted());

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
      printedPaper: printed?.color ?? null,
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

  /** The layers of the document, without the paper printed in it. */
  async function plainLayers() {
    const layers = await app.pdfDocument.getOptionalContentConfig();
    if (printed) layers.setVisibility(printed.id, false);
    return layers;
  }

  async function drawPreview(number, id, plain) {
    const pdfDocument = app.pdfDocument;
    if (previewDocument !== pdfDocument) {
      previews.clear();
      previewDocument = pdfDocument;
    }
    const key = `${number}:${viewer.pagesRotation}:${plain}`;
    if (previews.has(key)) return previews.get(key);
    const page = await pdfDocument.getPage(number);
    if (id !== previewId) return null;
    const rotation = (page.rotate + viewer.pagesRotation) % 360;
    const natural = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: PREVIEW_WIDTH / Math.max(natural.width, natural.height / 1.5), rotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    previewTask = page.render({ canvasContext: canvas.getContext("2d"), viewport, optionalContentConfigPromise: plain ? plainLayers() : viewer.optionalContentConfigPromise });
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
    // A page by its place, or by what the reader typed.
    const page = Number.isInteger(data.page) ? data.page : facade.resolvePageText(app, data.text);
    let image = null;
    if (page) {
      try {
        image = await drawPreview(page, id, data.plain === true);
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
    showPrinted = data.printed !== false;
    if (app.pdfDocument) void applyPrinted();
    const root = document.documentElement;
    if (data.color) root.dataset.lyceumPaper = data.dark ? "dark" : "light";
    else delete root.dataset.lyceumPaper;
    root.style.setProperty("--lyceum-paper", data.color ?? "#ffffff");
  });

  // --- Actions ---------------------------------------------------------------
  let uiManager = null;
  app.eventBus.on("annotationeditoruimanager", event => {
    uiManager = event.uiManager;
    if (!uiManager) return;
    // PDF.js 4.10 selects and focuses a stroke while its drawing session is still
    // open, which ends the session a second time and removes the stroke.
    const { addLayer } = uiManager;
    uiManager.addLayer = layer => {
      const { createAndAddNewEditor } = layer;
      layer.createAndAddNewEditor = (position, isCentered, data = {}) => {
        // It also takes the end of the stroke for a click, and adds an empty one,
        // with which the document cannot be saved.
        if (data.drawId === undefined && uiManager.getMode() === EDIT_MODES.draw) return null;
        if (data.drawId === undefined) return createAndAddNewEditor.call(layer, position, isCentered, data);
        layer.commitOrRemove = () => false;
        try {
          return createAndAddNewEditor.call(layer, position, isCentered, data);
        } finally {
          delete layer.commitOrRemove;
          queueMicrotask(() => layer.endDrawingSession());
        }
      };
      return addLayer.call(uiManager, layer);
    };
  });
  const edit = { tool: null, canUndo: false, canRedo: false, selected: false };
  const sendEdit = () => bus.emit(EVT_EDIT_STATE, { edit: { ...edit } });
  app.eventBus.on("annotationeditormodechanged", ({ mode }) => {
    edit.tool = Object.keys(EDIT_MODES).find(tool => EDIT_MODES[tool] === mode) ?? null;
    document.documentElement.toggleAttribute("data-lyceum-editing", edit.tool !== null);
    sendEdit();
  });
  app.eventBus.on("annotationeditorstateschanged", ({ details }) => {
    edit.canUndo = Boolean(details.hasSomethingToUndo);
    edit.canRedo = Boolean(details.hasSomethingToRedo);
    edit.selected = Boolean(details.hasSelectedEditor);
    sendEdit();
  });
  const setMode = mode => app.eventBus.dispatch("switchannotationeditormode", { source: app, mode });
  const setParam = (type, value) => app.eventBus.dispatch("switchannotationeditorparams", { source: app, type, value });
  bus.onCommand(CMD_EDIT, async data => {
    if (!isEditCommand(data) || !app.pdfDocument) return;
    if (data.tool !== undefined) setMode(data.tool ? EDIT_MODES[data.tool] : EDITOR_NONE);
    if (data.color) for (const type of COLOR_PARAMS) setParam(type, data.color);
    if (data.textSize) setParam(TEXT_SIZE_PARAM, data.textSize);
    if (data.thickness) setParam(THICKNESS_PARAM, data.thickness);
    if (data.run) app.eventBus.dispatch("editingaction", { source: app, name: data.run });
    if (data.image) {
      setMode(EDIT_MODES.image);
      const [, type, encoded] = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(data.image) ?? [];
      if (!encoded) return;
      // The policy of the frame does not let it fetch a data: address.
      const bytes = Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0));
      // The mode changes in its own time; before that this would be a drawing.
      const ready = () => uiManager?.getMode() === EDIT_MODES.image && uiManager.currentLayer;
      for (let wait = 0; wait < 40 && !ready(); wait += 1) await new Promise(done => setTimeout(done, 50));
      if (ready()) uiManager.currentLayer.pasteEditor(EDIT_MODES.image, { bitmapFile: new File([bytes], "image", { type }) });
    }
    sendState(true);
  });
  const actions = {
    "zoom-in": () => app.zoomIn(),
    "zoom-out": () => app.zoomOut(),
    "fit-width": () => { viewer.currentScaleValue = "page-width"; },
    "fit-page": () => { viewer.currentScaleValue = "page-fit"; },
    spread: () => { viewer.spreadMode = viewer.spreadMode === SPREAD_NONE ? SPREAD_EVEN : SPREAD_NONE; },
    rotate: () => app.rotatePages(90),
  };
  bus.onCommand(CMD_VIEWER_ACTION, async data => {
    if (!isViewerActionCommand(data) || !app.pdfDocument) return;
    await actions[data.action]?.(); // "go" and "riffle" belong to the book edge.
    sendState(true);
  });

  let told = 0;
  window.addEventListener("pointermove", ({ timeStamp, clientX, clientY }) => {
    if (timeStamp - told < POINTER_EVERY_MS) return;
    told = timeStamp;
    bus.emit(EVT_POINTER_INSIDE, { x: clientX, y: clientY });
  }, { capture: true, passive: true });

  // What PDF.js does with Ctrl+P: the host has its own dialog.
  window.print = () => bus.emit(EVT_BAR_KEY, { key: "print" });

  // --- Keys of the bar pressed on the page -------------------------------------
  // PDF.js would open its own (hidden) search field and page box.
  window.addEventListener("keydown", event => {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    let name = null;
    if (command && !event.altKey && !event.shiftKey && key === "f") name = "find";
    else if (command && event.altKey && key === "g") name = "page";
    else if (command && !event.altKey && key === "s") name = "save";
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
