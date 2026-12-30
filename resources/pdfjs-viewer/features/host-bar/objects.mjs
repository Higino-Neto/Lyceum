// What PDF.js does not have for the texts, drawings and images put on a page:
// a box drawn around several to select them, and corners that resize a text.
const TEXT = "freetext";
/** AnnotationEditorParamsType. */
const TEXT_SIZE = 11;
/** AnnotationEditorType. */
const TEXT_MODE = 3;
const MIN_TEXT = 4;
const MAX_TEXT = 200;
const CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"];
/** Under this many pixels it was a click. */
const CLICK_SLOP = 4;

const textSizeOf = editor => editor.propertiesToUpdate.find(([type]) => type === TEXT_SIZE)?.[1];

/** The corner of a box, on the screen. */
function cornerOf(rect, corner) {
  return { x: corner.endsWith("Left") ? rect.left : rect.right, y: corner.startsWith("top") ? rect.top : rect.bottom };
}

let leaving = null;

export function installObjects(uiManager) {
  leaving?.abort();
  leaving = new AbortController();
  /** The text that was being written when the keys left this page. */
  let writing = null;
  // Back from the bar or from another window: the writing goes on where it was.
  window.addEventListener("focus", () => {
    const editor = writing;
    writing = null;
    if (!editor?.div?.isConnected || !editor.isInEditMode() || editor.div.contains(document.activeElement)) return;
    const selection = getSelection();
    const range = selection?.rangeCount && editor.editorDiv.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : null;
    editor.editorDiv.focus({ preventScroll: true });
    if (!range) return;
    selection.removeAllRanges();
    selection.addRange(range);
  }, { signal: leaving.signal });

  // A text has no way to be resized without an entry in the history: here the
  // steps of one drag are run without it, and the whole drag is one entry.
  const { addCommands } = uiManager;
  let silent = false;
  let changed = null;
  uiManager.addCommands = params => {
    if (silent) {
      params.cmd();
      return;
    }
    // PDF.js joins changes of the same kind in a row, even of two objects.
    const target = uiManager.firstSelectedEditor;
    addCommands.call(uiManager, changed === target ? params : { ...params, overwriteIfSameType: false });
    changed = target;
  };

  function setText(editor, size, anchor, corner) {
    silent = true;
    try {
      editor.updateParams(TEXT_SIZE, size);
    } finally {
      silent = false;
    }
    // The corner across from the one in the hand does not move.
    const now = cornerOf(editor.div.getBoundingClientRect(), corner);
    editor.translate(...editor.screenToPageTranslation(anchor.x - now.x, anchor.y - now.y));
  }

  function resizeText(editor, corner, down) {
    if (down.button !== 0) return;
    down.preventDefault();
    down.stopPropagation();
    // Without it the keys, as Ctrl+Z, would still go to the bar.
    editor.div.focus({ preventScroll: true });
    const across = CORNERS[(CORNERS.indexOf(corner) + 2) % CORNERS.length];
    const start = editor.div.getBoundingClientRect();
    const anchor = cornerOf(start, across);
    const from = cornerOf(start, corner);
    const before = { size: textSizeOf(editor), x: editor.x, y: editor.y };
    const diagonal = { x: from.x - anchor.x, y: from.y - anchor.y };
    const length = diagonal.x ** 2 + diagonal.y ** 2;
    // On the window: PDF.js moves the text in the document as it changes, and the corner would let go.
    const move = event => {
      event.stopPropagation();
      const along = ((event.clientX - anchor.x) * diagonal.x + (event.clientY - anchor.y) * diagonal.y) / length;
      const size = Math.round(Math.min(MAX_TEXT, Math.max(MIN_TEXT, before.size * along)) * 2) / 2;
      if (size === textSizeOf(editor)) return;
      setText(editor, size, anchor, across);
      uiManager.updateUI(editor);
    };
    const end = event => {
      event.stopPropagation();
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      const after = { size: textSizeOf(editor), x: editor.x, y: editor.y };
      if (after.size === before.size) return;
      const put = ({ size, x, y }) => () => {
        silent = true;
        try {
          editor.updateParams(TEXT_SIZE, size);
        } finally {
          silent = false;
        }
        editor.x = x;
        editor.y = y;
        editor.fixAndSetPosition();
        uiManager.updateUI(editor);
      };
      uiManager.addCommands({ cmd: put(after), undo: put(before), mustExec: false });
      uiManager.updateUI(editor);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
  }

  function addCorners(editor) {
    if (editor.editorType !== TEXT || !editor.div || editor.div.querySelector(".lyceumTextCorners")) return;
    const corners = document.createElement("div");
    corners.className = "resizers lyceumTextCorners";
    for (const corner of CORNERS) {
      const handle = document.createElement("div");
      handle.className = `resizer ${corner}`;
      handle.addEventListener("pointerdown", event => resizeText(editor, corner, event));
      corners.append(handle);
    }
    editor.div.append(corners);
  }

  /** Writes in a text where it was clicked: at once with the text tool, or once it is the one selected. */
  function addClickToWrite(editor) {
    if (editor.editorType !== TEXT || !editor.div || editor.div.dataset.lyceumWrites) return;
    editor.div.dataset.lyceumWrites = "true";
    // The keys leaving for the bar, or for another window, do not end the writing.
    // Only after this event is it known whether they are still in this page.
    editor.div.addEventListener("focusout", event => {
      if (event.relatedTarget || !editor.isInEditMode()) return;
      event.stopImmediatePropagation();
      setTimeout(() => {
        if (!document.hasFocus()) writing = editor;
        else if (!editor.div?.contains(document.activeElement)) editor.focusout(event);
      });
    }, true);
    let down = null;
    const write = event => {
      if (!editor.isInEditMode()) {
        // PDF.js changes to the text tool, and that finishes the text just as it starts.
        uiManager.updateToolbar = () => {};
        try {
          editor.enterInEditMode();
        } finally {
          delete uiManager.updateToolbar;
        }
      }
      const place = document.caretPositionFromPoint?.(event.clientX, event.clientY);
      const range = place ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
      const node = place?.offsetNode ?? range?.startContainer;
      if (node && editor.editorDiv.contains(node)) getSelection()?.collapse(node, place?.offset ?? range.startOffset);
    };
    editor.div.addEventListener("pointerdown", event => {
      const alone = editor.isSelected && uiManager.getEditors(editor.pageIndex).filter(other => other.isSelected).length === 1;
      const plain = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.target.closest?.(".resizer, .editToolbar");
      down = plain && !editor.isInEditMode() && (alone || uiManager.getMode() === TEXT_MODE) ? { x: event.clientX, y: event.clientY } : null;
    }, true);
    editor.div.addEventListener("pointerup", event => {
      const start = down;
      down = null;
      // After PDF.js, which selects the text on this same event.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < CLICK_SLOP) setTimeout(() => write(event));
    });
    editor.div.addEventListener("dblclick", event => { if (!editor.isInEditMode()) write(event); }, true);
  }

  /** Drawn on an empty part of the page: what it touches is selected. */
  function drawBox(layer, isSelecting, down) {
    if (down.button !== 0 || down.target !== layer.div || !isSelecting()) return;
    const page = layer.div.getBoundingClientRect();
    const box = document.createElement("div");
    box.className = "lyceumSelectBox";
    const area = event => ({
      left: Math.max(page.left, Math.min(down.clientX, event.clientX)),
      top: Math.max(page.top, Math.min(down.clientY, event.clientY)),
      right: Math.min(page.right, Math.max(down.clientX, event.clientX)),
      bottom: Math.min(page.bottom, Math.max(down.clientY, event.clientY)),
    });
    const kept = down.ctrlKey || down.metaKey || down.shiftKey ? uiManager.getEditors(layer.pageIndex).filter(editor => editor.isSelected) : [];
    const move = event => {
      const { left, top, right, bottom } = area(event);
      if (!box.isConnected && Math.hypot(right - left, bottom - top) < CLICK_SLOP) return;
      if (!box.isConnected) layer.div.append(box);
      Object.assign(box.style, { left: `${left - page.left}px`, top: `${top - page.top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    };
    const end = event => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!box.isConnected) return;
      box.remove();
      if (event.type === "pointercancel") return;
      const { left, top, right, bottom } = area(event);
      // After PDF.js, for which this was a click that selects nothing.
      setTimeout(() => {
        uiManager.unselectAll();
        const touched = uiManager.getEditors(layer.pageIndex).filter(editor => {
          const rect = editor.div?.getBoundingClientRect();
          return rect && rect.width > 0 && rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
        });
        for (const editor of new Set([...kept, ...touched])) uiManager.toggleSelected(editor);
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return {
    /** To be called with each layer PDF.js makes for a page. */
    prepareLayer(layer, isSelecting) {
      const { add } = layer;
      layer.add = editor => {
        add.call(layer, editor);
        addCorners(editor);
        addClickToWrite(editor);
      };
      layer.div.addEventListener("pointerdown", event => drawBox(layer, isSelecting, event));
    },
  };
}
