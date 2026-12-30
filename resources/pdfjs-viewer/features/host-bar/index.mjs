// The viewer's side of the reader bar, which the host draws: runs its actions,
// tells it where the reader is, searches, and draws the preview of the page
// being typed. Uses the open document; never moves the reading position itself.
import {
  CMD_FIND,
  CMD_PREVIEW_PAGE,
  CMD_EDIT,
  CMD_SET_BORDERLESS,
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
  isPdfBorderless,
  isPdfPaper,
  isViewerActionCommand,
} from "../../lyceum-core.mjs";
import { installDrafts } from "./drafts.mjs";
import { installObjects } from "./objects.mjs";
import { bleachCanvas, bleachColor, findTint } from "./tint.mjs";

const PREVIEW_WIDTH = 400;
const PREVIEW_CACHE = 24;
const POINTER_EVERY_MS = 200;
const SPREAD_NONE = 0;
const SPREAD_EVEN = 2; // The cover alone, then pairs, as in a printed book.
/** AnnotationEditorType of each tool. In the one of images a click on the page adds nothing, so it is the one to select with. */
const EDIT_MODES = { text: 3, select: 13, draw: 15 };
const EDITOR_NONE = 0;
const KINDS = { freetext: "text", ink: "draw", stamp: "image" };
/** AnnotationMode: also what was drawn or written and not saved. */
const WITH_EDITS = 3;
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
  let paper = { color: null, dark: false };
  let showPrinted = true;
  // The colour the pages themselves have, which a chosen paper takes out.
  let tint = null;
  let tintOf = null;
  let marksLayer = null;
  let choosing = false;
  const isOwnMarks = group => Boolean(marksLayer) && group.name === `Lyceum marks ${marksLayer}`;

  function showPaper() {
    const root = document.documentElement;
    const { color, dark } = paper;
    const bleach = !showPrinted && tint && !dark ? tint : null;
    // Pages dark already are not turned again.
    if (color) root.dataset.lyceumPaper = !dark ? "light" : tint?.dark && !showPrinted ? "darkened" : "dark";
    else delete root.dataset.lyceumPaper;
    root.style.setProperty("--lyceum-paper", color ?? "#ffffff");
    if (bleach) root.dataset.lyceumBleach = bleach.dark ? "dark" : "light";
    else delete root.dataset.lyceumBleach;
    root.style.setProperty("--lyceum-bleach", bleach ? bleachColor(bleach) : "#000000");
  }

  async function lookForTint() {
    const pdfDocument = app.pdfDocument;
    if (!pdfDocument || (showPrinted && !choosing) || tintOf === pdfDocument) return;
    tintOf = pdfDocument;
    tint = null;
    const found = await findTint(pdfDocument, plainLayers, () => tintOf === pdfDocument && app.pdfDocument === pdfDocument);
    if (tintOf !== pdfDocument || !found) return;
    tint = found;
    previews.clear();
    showPaper();
    sendState();
  }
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
    const marks = Object.entries(layers.getGroups() ?? {}).filter(([, group]) => isOwnMarks(group) && group.visible);
    if (marks.length > 0 || (found && (force || found.visible !== showPrinted))) {
      if (found) layers.setVisibility(found.id, showPrinted);
      for (const [id] of marks) layers.setVisibility(id, false);
      previews.clear();
      viewer.optionalContentConfigPromise = Promise.resolve(layers);
    }
    if (changed) sendState();
    await lookForTint();
  }
  app.eventBus.on("pagesinit", () => void applyPrinted());
  // PDF.js would still show the notes of marks that are left out.
  app.eventBus.on("annotationlayerrendered", async ({ source, pageNumber }) => {
    const annotations = await source.pdfPage?.getAnnotations().catch(() => []) ?? [];
    for (const { id, subtype, popupRef } of annotations) {
      // What is written or drawn on the page is there to be read: PDF.js would say it again in a yellow note.
      if (subtype !== "FreeText" && subtype !== "Ink") continue;
      for (const note of viewer.getPageView(pageNumber - 1)?.div.querySelectorAll(`[data-annotation-id="popup_${id}"]${popupRef ? `, [data-annotation-id="${popupRef}"]` : ""}`) ?? []) note.classList.add("lyceumSaidOnPage");
    }
    if (!marksLayer) return;
    for (const { id, subtype, titleObj } of annotations) {
      if (subtype !== "Highlight" || titleObj?.str !== "Lyceum") continue;
      for (const part of viewer.getPageView(pageNumber - 1)?.div.querySelectorAll(`[data-annotation-id="${id}"], [data-annotation-id="popup_${id}"]`) ?? []) part.hidden = true;
    }
  });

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
      tint: tint?.color ?? null,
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

  /** The layers of the document, without the paper and the marks Lyceum saved in it. */
  async function plainLayers() {
    const layers = await app.pdfDocument.getOptionalContentConfig();
    for (const [id, group] of Object.entries(layers?.getGroups() ?? {})) {
      if (/^Lyceum paper #/i.test(group.name ?? "") || isOwnMarks(group)) layers.setVisibility(id, false);
    }
    return layers;
  }

  async function drawPreview(number, id, plain, edits) {
    const pdfDocument = app.pdfDocument;
    if (previewDocument !== pdfDocument) {
      previews.clear();
      previewDocument = pdfDocument;
    }
    const key = `${number}:${viewer.pagesRotation}:${plain}`;
    if (!edits && previews.has(key)) return previews.get(key);
    const page = await pdfDocument.getPage(number);
    if (edits) await drafts.prepare();
    if (id !== previewId) return null;
    const rotation = (page.rotate + viewer.pagesRotation) % 360;
    const natural = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: PREVIEW_WIDTH / Math.max(natural.width, natural.height / 1.5), rotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    previewTask = page.render({ canvasContext: canvas.getContext("2d"), viewport, optionalContentConfigPromise: plain ? plainLayers() : viewer.optionalContentConfigPromise, ...(edits ? { annotationMode: WITH_EDITS } : {}) });
    await previewTask.promise;
    if (tint && (plain || !showPrinted)) bleachCanvas(canvas, tint);
    const image = canvas.toDataURL("image/jpeg", 0.85);
    if (previewDocument === pdfDocument && !edits) {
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
        image = await drawPreview(page, id, data.plain === true, data.edits === true);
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
    marksLayer = typeof data.marksLayer === "string" ? data.marksLayer : null;
    choosing = data.choosing === true;
    paper = { color: data.color, dark: data.dark };
    showPaper();
    if (app.pdfDocument) void applyPrinted();
  });

  bus.onCommand(CMD_SET_BORDERLESS, data => {
    if (!isPdfBorderless(data)) return;
    const changed = viewer.removePageBorders !== data.borderless;
    viewer.removePageBorders = data.borderless;
    viewer.viewer.classList.toggle("removePageBorders", data.borderless);
    if (!app.pdfDocument) return;
    if (data.fit) viewer.currentScaleValue = `page-${data.fit === "page" ? "fit" : "width"}`;
    // The same words give another size now that there is nothing around the page.
    else if (changed && String(viewer.currentScaleValue).startsWith("page-")) viewer.currentScaleValue = String(viewer.currentScaleValue);
    sendState(true);
  });

  // --- Actions ---------------------------------------------------------------
  let uiManager = null;
  const drafts = installDrafts({ bus, app });
  app.__lyceumDrafts = drafts;
  app.eventBus.on("annotationeditoruimanager", event => {
    uiManager = event.uiManager;
    if (!uiManager) return;
    drafts.attach(uiManager);
    // PDF.js says that nothing is selected when a text stops being written, and
    // then nothing at all when that changes: the selection itself is what is read.
    for (const name of ["setSelected", "toggleSelected", "unselect", "unselectAll"]) {
      const method = uiManager[name];
      uiManager[name] = (...args) => {
        // PDF.js gives the keys to the page being seen, which may not be drawn yet.
        if (!uiManager.currentLayer && document.activeElement?.closest?.(".annotationEditorLayer")) document.activeElement.blur();
        const result = method.apply(uiManager, args);
        syncSelected();
        return result;
      };
    }
    const objects = installObjects(uiManager);
    // PDF.js 4.10 selects and focuses a stroke while its drawing session is still
    // open, which ends the session a second time and removes the stroke.
    const { addLayer } = uiManager;
    uiManager.addLayer = layer => {
      const { createAndAddNewEditor } = layer;
      objects.prepareLayer(layer, () => uiManager.getMode() === EDIT_MODES.select);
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
          queueMicrotask(() => {
            layer.endDrawingSession();
            // The pen goes on: a stroke is picked up with the tool that selects.
            if (uiManager.getMode() === EDIT_MODES.draw) uiManager.unselectAll();
          });
        }
      };
      return addLayer.call(uiManager, layer);
    };
  });
  const edit = { tool: null, canUndo: false, canRedo: false, selected: false, kind: null, color: null, size: null };
  const sendEdit = () => bus.emit(EVT_EDIT_STATE, { edit: { ...edit } });
  app.eventBus.on("annotationeditormodechanged", ({ mode }) => {
    edit.tool = Object.keys(EDIT_MODES).find(tool => EDIT_MODES[tool] === mode) ?? null;
    document.documentElement.toggleAttribute("data-lyceum-editing", edit.tool !== null);
    sendEdit();
  });
  app.eventBus.on("annotationeditorstateschanged", ({ details }) => {
    edit.canUndo = Boolean(details.hasSomethingToUndo);
    edit.canRedo = Boolean(details.hasSomethingToRedo);
    syncSelected(true);
  });
  let toldEdit = "";
  function syncSelected(force = false) {
    readSelected();
    const now = JSON.stringify(edit);
    if (!force && now === toldEdit) return;
    toldEdit = now;
    sendEdit();
  }
  /** What the first of the selected ones is, for the bar to show its colour and size. */
  function readSelected() {
    const editor = uiManager?.firstSelectedEditor ?? null;
    edit.selected = editor !== null;
    const values = new Map(editor?.propertiesToUpdate ?? []);
    edit.kind = KINDS[editor?.editorType] ?? null;
    const color = COLOR_PARAMS.map(type => values.get(type)).find(Boolean);
    edit.color = /^#[0-9a-f]{6}$/i.test(color ?? "") ? color.toLowerCase() : null;
    edit.size = values.get(TEXT_SIZE_PARAM) ?? values.get(THICKNESS_PARAM) ?? null;
  }
  app.eventBus.on("annotationeditorparamschanged", () => {
    syncSelected();
  });
  const setMode = mode => app.eventBus.dispatch("switchannotationeditormode", { source: app, mode });
  const setParam = (type, value) => app.eventBus.dispatch("switchannotationeditorparams", { source: app, type, value });
  bus.onCommand(CMD_EDIT, async data => {
    if (!isEditCommand(data) || !app.pdfDocument) return;
    if (data.tool !== undefined) setMode(data.tool ? EDIT_MODES[data.tool] : EDITOR_NONE);
    if (data.color) for (const type of COLOR_PARAMS) setParam(type, data.color);
    if (data.textSize) setParam(TEXT_SIZE_PARAM, data.textSize);
    if (data.thickness) setParam(THICKNESS_PARAM, data.thickness);
    if (edit.selected && (data.color || data.textSize || data.thickness)) {
      // PDF.js only tells of the changes made by undoing.
      syncSelected();
      drafts.changed();
    }
    if (data.run) app.eventBus.dispatch("editingaction", { source: app, name: data.run });
    if (data.image) {
      setMode(EDIT_MODES.select);
      const [, type, encoded] = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(data.image) ?? [];
      if (!encoded) return;
      // The policy of the frame does not let it fetch a data: address.
      const bytes = Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0));
      // The mode changes in its own time; before that this would be a drawing.
      const ready = () => uiManager?.getMode() === EDIT_MODES.select && uiManager.currentLayer;
      for (let wait = 0; wait < 40 && !ready(); wait += 1) await new Promise(done => setTimeout(done, 50));
      if (ready()) uiManager.currentLayer.pasteEditor(EDIT_MODES.select, { bitmapFile: new File([bytes], "image", { type }) });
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
    // While editing, a letter is always meant as text: in PDF.js "r" would turn the page, and a space add an image.
    if (!name && edit.tool && !command && !event.altKey && (/^\S$/u.test(event.key) || (!edit.selected && (key === " " || key === "enter"))) && !event.target.closest?.("input, textarea, [contenteditable=true]")) event.stopImmediatePropagation();
    if (!name) return;
    if (name !== "escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    bus.emit(EVT_BAR_KEY, { key: name });
  }, true);

  sendState(true);
}
