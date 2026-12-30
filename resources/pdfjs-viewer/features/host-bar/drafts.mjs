// What was written, drawn or put on a PDF, kept on this computer until it is
// saved in the file itself: leaving the book, or the app closing, loses nothing.
import { CMD_FORGET_EDITS } from "../../lyceum-core.mjs";

const DATABASE = "lyceum-pdf-edits";
const STORE = "drafts";
const WRITE_AFTER_MS = 150;
/** PDF.js saves in the file what the storage has under this prefix. */
const STORED = "pdfjs_internal_editor_draft_";
/** AnnotationEditorType. */
const TEXT = 3;
const STAMP = 13;

const done = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

let database = null;
function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}
async function run(mode, work) {
  return done(work((await openDatabase()).transaction(STORE, mode).objectStore(STORE)));
}

/** The lines of a text still being written, which PDF.js only reads when it is finished. */
function writtenText(editor) {
  return Array.from(editor.editorDiv.childNodes, node => (node.nodeType === Node.TEXT_NODE ? node.nodeValue : node.innerText).replace(/[\r\n]+$/, ""))
    .join("\n").replaceAll("\xa0", " ").trimEnd();
}

/** The record of one object: `copy` makes it again, `raw` is what goes in the file. */
const images = new WeakMap();
const names = new WeakMap();
function recordOf(editor) {
  const writing = editor.isInEditMode?.() === true && editor.editorDiv;
  const { width, height } = editor;
  if (writing && !width) {
    // Its size is only measured when the text is finished.
    const [pageWidth, pageHeight] = editor.parentDimensions;
    const box = editor.div.getBoundingClientRect();
    editor.width = box.width / pageWidth;
    editor.height = box.height / pageHeight;
  }
  try {
    const raw = editor.serialize(false);
    if (!raw || raw.deleted) return null;
    delete raw.id;
    if (writing) raw.value = writtenText(editor);
    if (raw.annotationType === STAMP) {
      // The picture of an image takes long to encode, and does not change.
      let image = images.get(editor);
      if (image?.id !== raw.bitmapId) {
        const { bitmapUrl, accessibilityData } = editor.serialize(true);
        images.set(editor, image = { id: raw.bitmapId, bitmapUrl, accessibilityData });
      }
      return { raw, copy: { ...raw, bitmapId: undefined, bitmapUrl: image.bitmapUrl, accessibilityData: image.accessibilityData } };
    }
    const copy = editor.serialize(true);
    if (!names.has(editor)) names.set(editor, crypto.randomUUID());
    if (writing) copy.value = raw.value;
    // PDF.js leaves the padding of a text out of its place, which would move it at each opening.
    if (raw.annotationType === TEXT) copy.rect = editor.getRect(0, 0);
    return raw.annotationType === TEXT && !raw.value ? null : { raw, copy, own: names.get(editor) };
  } finally {
    if (writing) Object.assign(editor, { width, height });
  }
}

/** The text being written, kept at each key: a closing page has no time for the database. */
const LAST = "lyceum-pdf-last-text:";

const signatureOf = ({ objects, deleted }) => JSON.stringify([objects.map(({ raw }) => raw), deleted]);

export function installDrafts({ bus, app }) {
  let key = null;
  let uiManager = null;
  let editorType = null;
  let written = "";
  let timer = 0;
  /** Objects of pages not on screen yet, by the name they have in the storage. */
  let waiting = new Map();
  let waitingDeleted = [];
  const forgotten = new Set();

  /** The text being written: PDF.js no longer knows it once the keys are in another window. */
  function writing() {
    const id = document.querySelector('.freeTextEditor .internal[contenteditable="true"]')?.closest(".freeTextEditor").id;
    const editor = id ? uiManager?.getEditor(id) : null;
    return editor?.isInEditMode() ? editor : null;
  }

  const storage = () => app.pdfDocument?.annotationStorage;

  function collect() {
    const objects = [];
    const deleted = [...waitingDeleted];
    const values = new Set(Object.values(storage()?.getAll() ?? {}));
    // A new text is only put in the storage when it is finished.
    const active = writing();
    if (active && !active.isEmpty()) values.add(active);
    for (const value of values) {
      if (typeof value?.serialize !== "function") continue;
      if (value.annotationElementId) {
        const change = value.serialize(false);
        if (!change) continue;
        // One the file already had is taken out of it, and put again as it is now.
        const { id, pageIndex, popupRef } = change.deleted ? change : { ...value.serializeDeleted() };
        deleted.push({ id, pageIndex, popupRef });
      }
      const record = value.deleted ? null : recordOf(value);
      if (record) objects.push(record);
    }
    objects.push(...waiting.values());
    return { objects, deleted };
  }

  function keepText() {
    const active = writing();
    if (!key || forgotten.has(key) || !active || active.annotationElementId) return;
    try {
      const record = recordOf(active);
      if (record) localStorage.setItem(LAST + key, JSON.stringify(record));
      else localStorage.removeItem(LAST + key);
    } catch (error) {
      console.warn("[lyceum-edits] text not kept:", error);
    }
  }

  async function write() {
    window.clearTimeout(timer);
    timer = 0;
    if (!key || !uiManager || forgotten.has(key)) return;
    try {
      const draft = collect();
      const signature = signatureOf(draft);
      if (signature === written) return;
      written = signature;
      const target = key;
      const last = localStorage.getItem(LAST + target);
      if (draft.objects.length === 0 && draft.deleted.length === 0) await run("readwrite", store => store.delete(target));
      else await run("readwrite", store => store.put({ ...draft, at: Date.now() }, target));
      // Now the database has it, unless more was written meanwhile.
      if (last && localStorage.getItem(LAST + target) === last) localStorage.removeItem(LAST + target);
    } catch (error) {
      written = "";
      console.warn("[lyceum-edits] not kept:", error);
    }
  }
  const later = () => {
    if (!uiManager || (!timer && uiManager.getMode() === 0)) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(write, WRITE_AFTER_MS);
  };

  async function renewImages() {
    for (const { raw, copy } of waiting.values()) {
      if (raw.annotationType !== STAMP) continue;
      // Handing it to PDF.js empties it.
      raw.bitmap = await createImageBitmap(await imageOf(copy.bitmapUrl));
    }
  }

  function imageOf(url) {
    const [, type, encoded] = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url) ?? [];
    return new Blob([Uint8Array.from(atob(encoded ?? ""), letter => letter.charCodeAt(0))], { type });
  }

  /** PDF.js would let the first Ctrl+Z take out what was there before. */
  function withoutHistory(work) {
    const own = Object.hasOwn(uiManager, "addCommands") ? uiManager.addCommands : null;
    uiManager.addCommands = () => {};
    try {
      return work();
    } finally {
      if (own) uiManager.addCommands = own;
      else delete uiManager.addCommands;
    }
  }

  function takeOut(layer, { id }) {
    if (!editorType || uiManager.isDeletedAnnotationElement(id)) return;
    const name = layer.getNextId();
    layer.getNextId = () => name;
    try {
      editorType.deleteAnnotationElement({ parent: layer, _uiManager: uiManager, annotationElementId: id });
    } finally {
      delete layer.getNextId;
    }
    const gone = storage().getRawValue(name);
    if (gone) uiManager.addDeletedAnnotationElement(gone);
    const page = layer.div.closest(".page");
    for (const element of page?.querySelectorAll(`[data-annotation-id="${CSS.escape(id)}"]`) ?? []) element.hidden = true;
  }

  /** Makes again the objects of a page, now that it is on screen. */
  async function putBack(pageIndex) {
    const manager = uiManager;
    const layer = manager?.getLayer(pageIndex);
    if (!layer?.div || (waiting.size === 0 && waitingDeleted.length === 0)) return;
    const gone = waitingDeleted.filter(item => item.pageIndex === pageIndex);
    waitingDeleted = waitingDeleted.filter(item => item.pageIndex !== pageIndex);
    for (const item of gone) {
      storage().remove(`${STORED}${item.id}`);
      takeOut(layer, item);
    }
    if (gone.length > 0) {
      // The page was drawn with them: again, now without what was taken out.
      storage().resetModifiedIds();
      app.pdfViewer.getPageView(pageIndex)?.toggleEditingMode(manager.getMode() !== 0);
      app.pdfViewer.update();
    }
    for (const [name, record] of [...waiting]) {
      if (record.raw.pageIndex !== pageIndex) continue;
      const data = { ...record.copy };
      if (data.bitmapUrl) data.bitmapUrl = URL.createObjectURL(imageOf(data.bitmapUrl));
      const editor = await layer.deserialize(data).catch(() => null);
      if (manager !== uiManager || !waiting.has(name)) return;
      if (!editor || layer.div === null) continue;
      const { x, y } = editor;
      withoutHistory(() => layer.addOrRebuild(editor));
      if (data.annotationType === TEXT || data.annotationType === STAMP) {
        // PDF.js puts a copy beside the original.
        Object.assign(editor, { x, y });
        if (data.annotationType === TEXT && editor.rotation === 0) {
          // Rounding would move it a little at each opening.
          const [left, , , top] = editor.getRect(0, 0);
          const [pageWidth, pageHeight] = editor.pageDimensions;
          editor.x += (data.rect[0] - left) / pageWidth;
          editor.y -= (data.rect[3] - top) / pageHeight;
        }
        editor.fixAndSetPosition();
      }
      waiting.delete(name);
      storage().remove(name);
      if (manager.getMode() === 0) {
        editor.disableEditing();
        layer.div.hidden = false;
      }
    }
  }

  async function read() {
    const target = key;
    let draft = await run("readonly", store => store.get(target)).catch(() => null);
    const last = localStorage.getItem(LAST + target);
    if (last) {
      const record = JSON.parse(last);
      draft = { deleted: [], ...draft, objects: [...(draft?.objects ?? []).filter(({ own }) => own !== record.own), record] };
    }
    if (!draft || target !== key || forgotten.has(target) || !storage()) return;
    waiting = new Map(draft.objects.map((record, index) => [`${STORED}${index}`, record]));
    waitingDeleted = draft.deleted;
    written = signatureOf(draft);
    await renewImages();
    if (target !== key || !storage()) return;
    // Saving or printing takes them from here, with their pages never shown.
    for (const [name, { raw }] of waiting) storage().setValue(name, raw);
    for (const item of waitingDeleted) storage().setValue(`${STORED}${item.id}`, { ...item, deleted: true });
    for (let index = 0; index < app.pdfDocument.numPages; index += 1) if (uiManager?.getLayer(index)) await putBack(index);
  }

  app.eventBus.on("annotationeditorlayerrendered", ({ pageNumber }) => void putBack(pageNumber - 1));
  app.eventBus.on("annotationeditorstateschanged", later);
  app.eventBus.on("annotationeditorparamschanged", later);
  for (const name of ["input", "pointerup", "keyup"]) window.addEventListener(name, later, { capture: true, passive: true });
  window.addEventListener("input", keepText, { passive: true });
  window.addEventListener("pagehide", () => void write());
  // Nothing is lost by leaving: PDF.js would hold the window with a question that is never seen.
  window.addEventListener("beforeunload", event => event.stopImmediatePropagation());
  window.addEventListener("blur", () => void write());
  document.addEventListener("visibilitychange", () => { if (document.hidden) void write(); });

  bus.onCommand(CMD_FORGET_EDITS, data => {
    if (typeof data?.fileHash !== "string") return;
    forgotten.add(data.fileHash);
    localStorage.removeItem(LAST + data.fileHash);
    void run("readwrite", store => store.delete(data.fileHash)).catch(() => {});
  });

  return {
    /** To be called with the manager PDF.js makes for each document. */
    attach(manager) {
      uiManager = manager;
      key = /([0-9a-f]{64})\.pdf/i.exec(app.url ?? "")?.[1] ?? null;
      waiting = new Map();
      waitingDeleted = [];
      written = "";
      const { registerEditorTypes } = manager;
      manager.registerEditorTypes = types => {
        editorType ??= types[0];
        registerEditorTypes.call(manager, types);
      };
      if (key && !document.documentElement.dataset.lyceumPages) void read();
    },
    changed: later,
    /** Before PDF.js takes what is in the storage, to save it or to draw it. */
    async prepare() {
      // A text still being written goes too.
      writing()?.commitOrRemove();
      await renewImages();
    },
  };
}
