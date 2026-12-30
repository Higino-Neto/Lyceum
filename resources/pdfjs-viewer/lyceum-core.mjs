// GENERATED FILE - do not edit. Built by scripts/build-lyceum-core.mjs from src/core/pdf-reader-core.

// src/core/pdf-reader-core/contract.ts
var PDF_BRIDGE_VERSION = 1;
var PDF_VIEWER_ORIGIN = "lyceum-pdfjs://viewer";
var EVT_READY = "lyceum-pdfjs:ready";
var EVT_DOCUMENT_READY = "lyceum-pdfjs:document-ready";
var EVT_DOCUMENT_FAILED = "lyceum-pdfjs:document-failed";
var EVT_STATE_CHANGED = "lyceum-pdfjs:state-changed";
var EVT_RESTORE_COMPLETE = "lyceum-pdfjs:restore-complete";
var EVT_OUTLINE_LOADED = "lyceum-pdfjs:outline-loaded";
var EVT_TOGGLE_CHAPTERS = "lyceum-pdfjs:toggle-chapters";
var CMD_NAVIGATE = "lyceum-pdfjs:cmd-navigate";
var CMD_RESTORE = "lyceum-pdfjs:cmd-restore";
var CMD_GET_STATE = "lyceum-pdfjs:cmd-get-state";
var CMD_GET_OUTLINE = "lyceum-pdfjs:cmd-get-outline";
var CMD_SET_HIGHLIGHTS = "lyceum-pdfjs:key-concept-highlights";
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isFiniteNumber(value, { min = -Infinity } = {}) {
  return typeof value === "number" && Number.isFinite(value) && value >= min;
}
function isPdfViewState(value) {
  return isRecord(value) && Number.isInteger(value.page) && value.page > 0 && isFiniteNumber(value.currentScale, { min: 0 }) && value.currentScale > 0 && isFiniteNumber(value.scrollTop, { min: 0 }) && Number.isInteger(value.totalPages) && value.totalPages >= 0 && value.canAccess === true;
}
function isPdfSelectionRect(value) {
  return isRecord(value) && ["page", "left", "top", "width", "height"].every(
    (key) => isFiniteNumber(value[key])
  );
}
function isPdfSelectionPayload(value) {
  return isRecord(value) && typeof value.text === "string" && Number.isInteger(value.page) && value.page > 0 && Array.isArray(value.rects) && value.rects.every(isPdfSelectionRect);
}
function isOutlineNode(value) {
  if (!isRecord(value) || typeof value.title !== "string") {
    return false;
  }
  if (value.page !== null && !isFiniteNumber(value.page, { min: 1 })) {
    return false;
  }
  return Array.isArray(value.items) && value.items.every(isOutlineNode);
}
function isNavigateState(value) {
  return isRecord(value) && isFiniteNumber(value.page, { min: 1 }) && (value.currentScale === void 0 || isFiniteNumber(value.currentScale, { min: 0 })) && (value.scrollTop === void 0 || isFiniteNumber(value.scrollTop, { min: 0 }));
}
var CMD_SET_BOOK_LANDMARKS = "lyceum-pdfjs:book-landmarks";
function isBookLandmark(value) {
  return isRecord(value) && Number.isInteger(value.page) && value.page > 0 && (value.kind === "highlight" || value.kind === "note");
}
var CMD_EDIT = "lyceum-pdfjs:cmd-edit";
var CMD_FORGET_EDITS = "lyceum-pdfjs:cmd-forget-edits";
var EVT_EDIT_STATE = "lyceum-pdfjs:edit-state";
var EDIT_TOOLS = ["select", "text", "draw"];
function isEditCommand(value) {
  return isRecord(value) && (value.tool === void 0 || value.tool === null || EDIT_TOOLS.includes(value.tool)) && (value.color === void 0 || typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color)) && (value.textSize === void 0 || isFiniteNumber(value.textSize, { min: 1 })) && (value.thickness === void 0 || isFiniteNumber(value.thickness, { min: 1 })) && (value.run === void 0 || value.run === "undo" || value.run === "redo" || value.run === "delete") && (value.image === void 0 || typeof value.image === "string" && value.image.startsWith("data:image/"));
}
function isEditState(value) {
  return isRecord(value) && (value.tool === null || EDIT_TOOLS.includes(value.tool)) && ["canUndo", "canRedo", "selected"].every((key) => typeof value[key] === "boolean") && (value.kind === null || value.kind === "text" || value.kind === "draw" || value.kind === "image") && (value.color === null || typeof value.color === "string") && (value.size === null || isFiniteNumber(value.size, { min: 0 }));
}
var CMD_SET_THEME = "lyceum-pdfjs:cmd-set-theme";
var THEME_COLOR_NAME = /^[a-z][a-z0-9-]*$/;
function isPdfViewerTheme(value) {
  if (!isRecord(value) || value.theme !== "light" && value.theme !== "dark") {
    return false;
  }
  if (!isRecord(value.colors)) {
    return false;
  }
  if (value.selectionMotion !== void 0 && typeof value.selectionMotion !== "boolean") {
    return false;
  }
  return Object.entries(value.colors).every(
    ([name, color]) => THEME_COLOR_NAME.test(name) && typeof color === "string"
  );
}
var CMD_SET_STRINGS = "lyceum-pdfjs:cmd-set-strings";
function isPdfViewerStrings(value) {
  return isRecord(value);
}
var EVT_OPEN_LINK = "lyceum-pdfjs:open-link";
var EVT_EXPORT_PAGES = "lyceum-pdfjs:export-pages";
var EVT_REQUEST_EXERCISE_PAGES = "lyceum-pdfjs:request-exercise-pages";
var CMD_SET_PAGE_PICKS = "lyceum-pdfjs:cmd-set-page-picks";
var CMD_SET_PAGE_PICK_STATE = "lyceum-pdfjs:cmd-set-page-pick-state";
function isPageList(value) {
  return Array.isArray(value) && value.length <= 1e5 && value.every((page) => Number.isInteger(page) && page > 0);
}
function isPageListPayload(value) {
  return isRecord(value) && isPageList(value.pages);
}
function isPagePicksCommand(value) {
  return isPageListPayload(value) && isRecord(value) && (value.mode === "replace" || value.mode === "add" || value.mode === "remove");
}
function formatPageRanges(pages) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const start = sorted[index];
    let end = start;
    while (sorted[index + 1] === end + 1) {
      end += 1;
      index += 1;
    }
    parts.push(start === end ? `${start}` : `${start}\u2013${end}`);
  }
  return parts.join(", ");
}
function pageRuns(pages) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const runs = [];
  for (const page of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.to === page - 1) last.to = page;
    else runs.push({ from: page, to: page });
  }
  return runs;
}
var EVT_NOTE_SELECTION = "lyceum-pdfjs:note-selection";
var EVT_NOTE_ACTIVATE = "lyceum-pdfjs:note-activate";
var EVT_NOTE_DISMISS = "lyceum-pdfjs:note-dismiss";
var CMD_SET_ACTIVE_NOTE = "lyceum-pdfjs:cmd-active-note";
var CMD_FLASH_NOTE = "lyceum-pdfjs:cmd-flash-note";
var CMD_SET_NOTE_CONTEXT = "lyceum-pdfjs:cmd-note-context";
function isPdfFrameRect(value) {
  return isRecord(value) && ["left", "top", "width", "height"].every((key) => isFiniteNumber(value[key]));
}
function isPdfNoteSelectionEvent(value) {
  return isRecord(value) && (value.action === "highlight" || value.action === "note" || value.action === "attach" || value.action === "translate") && (value.color === void 0 || typeof value.color === "string") && isPdfSelectionPayload(value.selection) && isPdfFrameRect(value.rect);
}
function isPdfNoteActivateEvent(value) {
  return isRecord(value) && typeof value.noteId === "string" && value.noteId.length > 0 && isPdfFrameRect(value.rect);
}
var EVT_READING_SPOT = "lyceum-pdfjs:reading-spot";
var EVT_PAGES_SWAPPED = "lyceum-pdfjs:pages-swapped";
var CMD_SET_LOOK_STATE = "lyceum-pdfjs:cmd-set-look-state";
var CMD_SHOW_SPOT = "lyceum-pdfjs:cmd-show-spot";
var CMD_SWAP_PAGES = "lyceum-pdfjs:cmd-swap-pages";
var CMD_LOCATE_PASSAGES = "lyceum-pdfjs:cmd-locate-passages";
var EVT_PASSAGES_LOCATED = "lyceum-pdfjs:passages-located";
function isLocatedPassages(value) {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === "string" && Number.isInteger(item.page) && isFiniteNumber(item.top));
}
function isPdfSpot(value) {
  return isRecord(value) && Number.isInteger(value.page) && Number(value.page) > 0 && isFiniteNumber(value.top) && isFiniteNumber(value.bottom);
}
function isPdfSwapPages(value) {
  return isRecord(value) && typeof value.url === "string" && value.url.startsWith("lyceum-pdf://document/") && isPdfSpot(value.spot) && typeof value.paper === "string";
}
function scrollToKeepLine(line, viewportHeight) {
  const highest = viewportHeight * 0.1;
  const lowest = viewportHeight * 0.5;
  if (line.top < highest) return line.top - highest;
  if (line.bottom > lowest) return line.bottom - lowest;
  return 0;
}
var CMD_VIEWER_ACTION = "lyceum-pdfjs:cmd-viewer-action";
var CMD_FIND = "lyceum-pdfjs:cmd-find";
var CMD_PREVIEW_PAGE = "lyceum-pdfjs:cmd-preview-page";
var CMD_SET_PAPER = "lyceum-pdfjs:cmd-set-paper";
function isPdfPaper(value) {
  return isRecord(value) && typeof value.dark === "boolean" && (value.color === null || typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color));
}
var CMD_SET_BORDERLESS = "lyceum-pdfjs:cmd-set-borderless";
function isPdfBorderless(value) {
  return isRecord(value) && typeof value.borderless === "boolean" && (value.fit === void 0 || value.fit === "width" || value.fit === "page");
}
var CMD_SET_HIGHLIGHTER = "lyceum-pdfjs:cmd-set-highlighter";
var EVT_POINTER_INSIDE = "lyceum-pdfjs:pointer-inside";
var EVT_BAR_STATE = "lyceum-pdfjs:bar-state";
var EVT_FIND_STATE = "lyceum-pdfjs:find-state";
var EVT_PAGE_PREVIEW = "lyceum-pdfjs:page-preview";
var EVT_BAR_KEY = "lyceum-pdfjs:bar-key";
var VIEWER_ACTIONS = [
  "zoom-in",
  "zoom-out",
  "fit-width",
  "fit-page",
  "spread",
  "rotate",
  "riffle",
  "go"
];
function isViewerActionCommand(value) {
  return isRecord(value) && VIEWER_ACTIONS.includes(value.action) && (value.text === void 0 || typeof value.text === "string");
}
function isViewerBarState(value) {
  return isRecord(value) && Number.isInteger(value.page) && value.page > 0 && (value.label === null || typeof value.label === "string") && Number.isInteger(value.total) && value.total >= 0 && isFiniteNumber(value.scale, { min: 0 }) && (value.fit === null || value.fit === "width" || value.fit === "page") && typeof value.spread === "boolean" && typeof value.modified === "boolean" && [value.printedPaper, value.tint].every((color) => color == null || typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color));
}
function isFindRequest(value) {
  return isRecord(value) && typeof value.query === "string" && typeof value.matchCase === "boolean" && typeof value.wholeWord === "boolean" && (value.step === void 0 || value.step === "next" || value.step === "previous");
}
function isFindState(value) {
  return isRecord(value) && isFiniteNumber(value.current, { min: 0 }) && isFiniteNumber(value.total, { min: 0 }) && (value.status === "searching" || value.status === "found" || value.status === "missing");
}
function isPagePreview(value) {
  return isRecord(value) && Number.isInteger(value.id) && (value.page === null || Number.isInteger(value.page) && value.page > 0) && (value.label === null || typeof value.label === "string") && (value.image === null || typeof value.image === "string" && value.image.startsWith("data:image/"));
}
function isBarKey(value) {
  return value === "find" || value === "page" || value === "save" || value === "print" || value === "escape";
}
function resolvePageText(text, total, labels) {
  const typed = text.trim();
  if (!typed) return null;
  const exact = labels?.indexOf(typed) ?? -1;
  if (exact >= 0) return exact + 1;
  const loose = labels?.findIndex((label) => label.toLowerCase() === typed.toLowerCase()) ?? -1;
  if (loose >= 0) return loose + 1;
  if (!/^\d{1,7}$/.test(typed)) return null;
  const page = Number(typed);
  return page >= 1 && page <= total ? page : null;
}
var CMD_COLLECT_COPY = "lyceum-pdfjs:cmd-collect-copy";
var EVT_COPY_COLLECTED = "lyceum-pdfjs:copy-collected";
function isCollectCopyCommand(value) {
  return isRecord(value) && Number.isInteger(value.id) && typeof value.edits === "boolean" && Array.isArray(value.marks) && value.marks.every((mark) => isRecord(mark) && Number.isInteger(mark.page) && mark.page > 0 && isFiniteNumber(mark.top) && typeof mark.text === "string" && Array.isArray(mark.rects) && mark.rects.every(isPdfSelectionRect));
}
function isCollectedCopy(value) {
  return isRecord(value) && Number.isInteger(value.id) && Array.isArray(value.marks) && value.marks.every((rects) => Array.isArray(rects) && rects.every(isPdfSelectionRect)) && (value.bytes === null || Object.prototype.toString.call(value.bytes) === "[object Uint8Array]");
}

// src/core/pdf-reader-core/geometry.ts
function makeLayerRect(rect, layerBounds) {
  const left = Math.max(0, rect.left - layerBounds.left);
  const top = Math.max(0, rect.top - layerBounds.top);
  const right = Math.min(layerBounds.width, rect.right - layerBounds.left);
  const bottom = Math.min(layerBounds.height, rect.bottom - layerBounds.top);
  const width = right - left;
  const height = bottom - top;
  if (width < 0.5 || height < 0.5) {
    return null;
  }
  return { left, top, right, bottom, width, height };
}
function clusterIntoLines(items) {
  const lines = [];
  for (const item of items) {
    const rect = item.rects[0];
    if (!rect) {
      continue;
    }
    const center = (rect.top + rect.bottom) / 2;
    const threshold = Math.max(2, Math.min(8, rect.height * 0.45));
    let line = lines.find(
      (candidate) => Math.abs(candidate.center - center) <= candidate.threshold
    );
    if (!line) {
      line = {
        center,
        threshold,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        items: []
      };
      lines.push(line);
    }
    item.lineIndex = lines.indexOf(line);
    line.center = (line.center * line.items.length + center) / (line.items.length + 1);
    line.top = Math.min(line.top, rect.top);
    line.bottom = Math.max(line.bottom, rect.bottom);
    line.left = Math.min(line.left, ...item.rects.map((itemRect) => itemRect.left));
    line.right = Math.max(line.right, ...item.rects.map((itemRect) => itemRect.right));
    line.items.push(item);
  }
  return lines;
}
function mergeSelectionRects(rects) {
  if (rects.length <= 1) {
    return rects;
  }
  const sorted = rects.map((rect) => {
    const verticalInset = Math.min(1.5, rect.height * 0.12);
    return {
      left: rect.left,
      top: rect.top + verticalInset,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height - verticalInset
    };
  }).filter((rect) => rect.right - rect.left >= 0.5 && rect.bottom - rect.top >= 0.5).sort((a, b) => (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2 || a.left - b.left);
  const lines = [];
  for (const rect of sorted) {
    const center = (rect.top + rect.bottom) / 2;
    const line = lines.find((candidate) => Math.abs(candidate.center - center) <= candidate.threshold);
    if (line) {
      line.center = (line.center * line.rects.length + center) / (line.rects.length + 1);
      line.top = Math.min(line.top, rect.top);
      line.bottom = Math.max(line.bottom, rect.bottom);
      line.rects.push(rect);
    } else {
      const height = rect.bottom - rect.top;
      lines.push({
        center,
        threshold: Math.max(2, Math.min(7, height * 0.35)),
        top: rect.top,
        bottom: rect.bottom,
        rects: [rect]
      });
    }
  }
  const merged = [];
  for (const line of lines) {
    const intervals = line.rects.sort((a, b) => a.left - b.left);
    let current = null;
    for (const rect of intervals) {
      if (!current) {
        current = { left: rect.left, right: rect.right };
        continue;
      }
      if (rect.left <= current.right + 1.5) {
        current.right = Math.max(current.right, rect.right);
      } else {
        merged.push({
          left: current.left,
          top: line.top,
          width: current.right - current.left,
          height: line.bottom - line.top
        });
        current = { left: rect.left, right: rect.right };
      }
    }
    if (current) {
      merged.push({
        left: current.left,
        top: line.top,
        width: current.right - current.left,
        height: line.bottom - line.top
      });
    }
  }
  return merged;
}
function projectRectsToPage(rects, layerBounds, pageBounds, page) {
  if (pageBounds.width <= 0 || pageBounds.height <= 0) {
    return [];
  }
  const projected = [];
  for (const rect of rects) {
    projected.push({
      page,
      left: (layerBounds.left + rect.left - pageBounds.left) / pageBounds.width,
      top: (layerBounds.top + rect.top - pageBounds.top) / pageBounds.height,
      width: rect.width / pageBounds.width,
      height: rect.height / pageBounds.height
    });
  }
  return projected;
}

// src/core/pdf-reader-core/navigation-policy.ts
function createNavigationGuard() {
  let userNavigated = false;
  let pending = null;
  return {
    get userNavigated() {
      return userNavigated;
    },
    decide(mode, documentReady) {
      if (!documentReady) {
        if (mode === "navigate") {
          userNavigated = true;
        }
        return mode === "navigate" || !userNavigated ? { kind: "defer" } : { kind: "skip" };
      }
      if (mode === "restore" && userNavigated) {
        return { kind: "skip" };
      }
      if (mode === "navigate") {
        userNavigated = true;
      }
      return { kind: "apply" };
    },
    wait(state, mode) {
      pending = { state, mode };
    },
    consumePending() {
      const next = pending;
      pending = null;
      return next;
    }
  };
}

// src/core/pdf-reader-core/textModel.ts
function buildTextLayerModel(seeds, signature) {
  let cursor = 0;
  const items = [];
  for (const seed of seeds) {
    const start = cursor;
    const textLength = seed.text.length;
    const item = {
      key: seed.key,
      text: seed.text,
      rects: seed.rects,
      start,
      end: start + textLength,
      lineIndex: -1
    };
    cursor = item.end;
    items.push(item);
  }
  const lines = clusterIntoLines(items);
  lines.sort((a, b) => a.center - b.center || a.left - b.left);
  lines.forEach((line, index) => {
    line.items.sort((first, second) => first.start - second.start);
    for (const item of line.items) {
      item.lineIndex = index;
    }
  });
  return {
    signature,
    textLength: cursor,
    items,
    lines
  };
}

// src/core/pdf-reader-core/words.ts
var SEPARATOR_CHARS = new Set(' 	\n\r\v\f.,;:!?()[]{}|<>\xAB\xBB\u201C\u201D\u2018\u2019"\u201E\u2026\xB7/\\\u2013\u2014');
function isWordCharacter(char) {
  if (!char) {
    return false;
  }
  return !SEPARATOR_CHARS.has(char);
}
function findWordBounds(text, index) {
  if (!text) {
    return null;
  }
  const length = text.length;
  let offset = Math.max(0, Math.min(length - 1, index));
  if (!isWordCharacter(text[offset]) && offset > 0) {
    offset -= 1;
  }
  if (!isWordCharacter(text[offset])) {
    return null;
  }
  let start = offset;
  let end = offset + 1;
  while (start > 0 && isWordCharacter(text[start - 1])) {
    start -= 1;
  }
  while (end < length && isWordCharacter(text[end])) {
    end += 1;
  }
  return { start, end };
}

// src/core/pdf-reader-core/book-edge.ts
function edgePage(fraction, total) {
  return Math.max(1, Math.min(total, Math.floor(Math.max(0, fraction) * total) + 1));
}
function rifflePages(page, total, count) {
  const size = Math.min(total, count);
  const first = Math.max(1, Math.min(page - Math.floor(size / 2), total - size + 1));
  return Array.from({ length: size }, (_, index) => first + index);
}
function bookSections(outline, total) {
  const usable = (items) => items.flatMap((item) => item.page && item.page >= 1 && item.page <= total ? [item] : usable(item.items ?? []));
  const starts = [...new Map(usable(outline).sort((a, b) => a.page - b.page).map((item) => [item.page, item])).values()];
  if (!starts.length || starts[0]?.page !== 1) starts.unshift({ page: 1, title: starts.length ? "In\xEDcio" : "Livro" });
  return starts.map((item, index) => ({ title: item.title, page: item.page, end: (starts[index + 1]?.page ?? total + 1) - 1 }));
}

// src/core/selection/geometry.ts
var DEFAULTS = {
  gapFactor: 0.9,
  seamFactor: 0.6,
  lineOverlap: 0.5,
  coreHeightRatio: 0.75,
  radius: 3
};
var MIN_SIZE = 0.5;
function verticalOverlap(a, b) {
  return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
}
function horizontalOverlap(a, b) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left);
}
function isUsable(rect) {
  return Number.isFinite(rect.left) && Number.isFinite(rect.top) && Number.isFinite(rect.right) && Number.isFinite(rect.bottom) && rect.right - rect.left >= MIN_SIZE && rect.bottom - rect.top >= MIN_SIZE;
}
function clipRect(rect, clip) {
  if (!clip) return rect;
  return {
    left: Math.max(clip.left, rect.left),
    top: Math.max(clip.top, rect.top),
    right: Math.min(clip.right, rect.right),
    bottom: Math.min(clip.bottom, rect.bottom),
    whitespace: rect.whitespace
  };
}
function groupSelectionLines(rects, lineOverlap = DEFAULTS.lineOverlap) {
  const sorted = [...rects].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines = [];
  for (const rect of sorted) {
    const height = rect.bottom - rect.top;
    let best = null;
    let bestShare = 0;
    for (let index = lines.length - 1; index >= 0 && index >= lines.length - 4; index -= 1) {
      const line = lines[index];
      const share = verticalOverlap(line, rect) / Math.max(MIN_SIZE, Math.min(height, line.bottom - line.top));
      if (share > bestShare) {
        bestShare = share;
        best = line;
      }
    }
    if (best && bestShare >= lineOverlap) {
      best.rects.push(rect);
      best.top = Math.min(best.top, rect.top);
      best.bottom = Math.max(best.bottom, rect.bottom);
    } else {
      lines.push({ top: rect.top, bottom: rect.bottom, rects: [rect] });
    }
  }
  return lines;
}
function boxesForLine(line, gapFactor, coreHeightRatio) {
  const tallest = Math.max(...line.rects.map((rect) => rect.bottom - rect.top));
  const core = line.rects.filter((rect) => rect.bottom - rect.top >= tallest * coreHeightRatio);
  const top = Math.min(...core.map((rect) => rect.top));
  const bottom = Math.max(...core.map((rect) => rect.bottom));
  const lineHeight = bottom - top;
  const maxGap = Math.max(2, lineHeight * gapFactor);
  const intervals = [...line.rects].sort((a, b) => a.left - b.left);
  const boxes = [];
  let current = null;
  const flush = () => {
    if (current && current.inkRight - current.inkLeft >= MIN_SIZE) {
      boxes.push({
        left: current.inkLeft,
        right: current.inkRight,
        top,
        bottom,
        lineHeight,
        snappedTop: false,
        snappedBottom: false
      });
    }
    current = null;
  };
  for (const rect of intervals) {
    if (current && rect.left > current.reach + maxGap) flush();
    if (!current) {
      current = { reach: rect.right, inkLeft: Infinity, inkRight: -Infinity };
    } else {
      current.reach = Math.max(current.reach, rect.right);
    }
    if (!rect.whitespace) {
      current.inkLeft = Math.min(current.inkLeft, rect.left);
      current.inkRight = Math.max(current.inkRight, rect.right);
    }
  }
  flush();
  return boxes;
}
function resolveOverlaps(boxes) {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      if (horizontalOverlap(a, b) <= MIN_SIZE) continue;
      const overlap = verticalOverlap(a, b);
      if (overlap <= 0) continue;
      const [upper, lower] = a.top <= b.top ? [a, b] : [b, a];
      const ratio = Math.min(upper.lineHeight, lower.lineHeight) / Math.max(upper.lineHeight, lower.lineHeight);
      if (ratio >= 0.7 && lower.bottom > upper.bottom && lower.top > upper.top) {
        const middle = (Math.max(upper.top, lower.top) + Math.min(upper.bottom, lower.bottom)) / 2;
        upper.bottom = middle;
        lower.top = middle;
        upper.snappedBottom = true;
        lower.snappedTop = true;
        continue;
      }
      const small = upper.lineHeight < lower.lineHeight ? upper : lower;
      const large = small === upper ? lower : upper;
      if (small.top >= large.top && small.bottom <= large.bottom) {
        if (small.left >= large.left && small.right <= large.right) {
          small.bottom = small.top;
        } else if (small.left < large.left) {
          small.right = Math.min(small.right, large.left);
        } else {
          small.left = Math.max(small.left, large.right);
        }
      } else if (small.top < large.top) {
        small.bottom = Math.min(small.bottom, large.top);
      } else {
        small.top = Math.max(small.top, large.bottom);
      }
    }
  }
}
function closeSeams(boxes, seamFactor) {
  const byTop = [...boxes].sort((a, b) => a.top - b.top);
  for (let i = 0; i < byTop.length; i += 1) {
    const upper = byTop[i];
    let next = null;
    let nextGap = Infinity;
    for (let j = i + 1; j < byTop.length; j += 1) {
      const lower = byTop[j];
      if (horizontalOverlap(upper, lower) <= MIN_SIZE) continue;
      const gap = lower.top - upper.bottom;
      if (gap >= -MIN_SIZE && gap < nextGap) {
        next = lower;
        nextGap = gap;
      }
    }
    if (!next || nextGap <= 0) continue;
    const ratio = Math.min(upper.lineHeight, next.lineHeight) / Math.max(upper.lineHeight, next.lineHeight);
    if (ratio < 0.7 || nextGap > seamFactor * Math.min(upper.lineHeight, next.lineHeight)) continue;
    if (upper.snappedBottom || next.snappedTop) continue;
    const middle = upper.bottom + nextGap / 2;
    upper.bottom = middle;
    next.top = middle;
    upper.snappedBottom = true;
    next.snappedTop = true;
  }
}
function coversCorner(boxes, self, side, edge, radius) {
  const y = edge === "top" ? self.top : self.bottom;
  return boxes.some((other) => {
    if (other === self) return false;
    if (Math.abs((edge === "top" ? other.bottom : other.top) - y) > MIN_SIZE) return false;
    return side === "left" ? other.left <= self.left + radius && other.right > self.left : other.right >= self.right - radius && other.left < self.right;
  });
}
function buildSelectionBoxes(rects, options = {}) {
  const gapFactor = options.gapFactor ?? DEFAULTS.gapFactor;
  const seamFactor = options.seamFactor ?? DEFAULTS.seamFactor;
  const coreHeightRatio = options.coreHeightRatio ?? DEFAULTS.coreHeightRatio;
  const radius = options.radius ?? DEFAULTS.radius;
  const usable = rects.map((rect) => clipRect(rect, options.clip)).filter(isUsable);
  if (usable.length === 0) return [];
  const lines = groupSelectionLines(usable, options.lineOverlap ?? DEFAULTS.lineOverlap);
  const boxes = lines.flatMap((line) => boxesForLine(line, gapFactor, coreHeightRatio));
  resolveOverlaps(boxes);
  closeSeams(boxes, seamFactor);
  const kept = boxes.filter((box) => box.right - box.left >= MIN_SIZE && box.bottom - box.top >= MIN_SIZE);
  kept.sort((a, b) => a.top - b.top || a.left - b.left);
  return kept.map((box) => ({
    left: box.left,
    top: box.top,
    width: box.right - box.left,
    height: box.bottom - box.top,
    corners: {
      tl: !(box.snappedTop && coversCorner(kept, box, "left", "top", radius)),
      tr: !(box.snappedTop && coversCorner(kept, box, "right", "top", radius)),
      br: !(box.snappedBottom && coversCorner(kept, box, "right", "bottom", radius)),
      bl: !(box.snappedBottom && coversCorner(kept, box, "left", "bottom", radius))
    }
  }));
}
function withVerticalBand(rect, band) {
  if (!band || band.bottom - band.top < MIN_SIZE) return rect;
  return { ...rect, top: band.top, bottom: band.bottom };
}

// src/core/selection/text.ts
var SENTENCE_END = /* @__PURE__ */ new Set([".", "!", "?", "\u2026", "\u3002", "\uFF01", "\uFF1F"]);
var CLOSERS = /* @__PURE__ */ new Set(['"', "'", "\u201D", "\u2019", "\xBB", ")", "]"]);
var SPACE = /\s/;
function isSentenceBreak(text, index, lineStarts) {
  let cursor = index + 1;
  while (cursor < text.length && CLOSERS.has(text[cursor]) && !lineStarts?.has(cursor)) cursor += 1;
  if (cursor >= text.length) return true;
  const atLineStart = lineStarts?.has(cursor) ?? false;
  if (!atLineStart && !SPACE.test(text[cursor])) return false;
  const next = atLineStart ? text[cursor] : text.slice(cursor).trimStart()[0];
  if (text[index] === "." && next && next !== next.toUpperCase()) return false;
  return true;
}
function findSentenceBounds(text, index, lineStarts) {
  if (!text.trim()) return null;
  const at = Math.max(0, Math.min(text.length - 1, index));
  let start = 0;
  for (let cursor = at - 1; cursor >= 0; cursor -= 1) {
    if (SENTENCE_END.has(text[cursor]) && isSentenceBreak(text, cursor, lineStarts)) {
      start = cursor + 1;
      break;
    }
  }
  let end = text.length;
  for (let cursor = at; cursor < text.length; cursor += 1) {
    if (SENTENCE_END.has(text[cursor]) && isSentenceBreak(text, cursor, lineStarts)) {
      end = cursor + 1;
      while (end < text.length && CLOSERS.has(text[end])) end += 1;
      break;
    }
  }
  while (start < end && SPACE.test(text[start])) start += 1;
  while (end > start && SPACE.test(text[end - 1])) end -= 1;
  return end > start ? { start, end } : null;
}

// src/core/pdf-reader-core/text-anchor.ts
var LETTER = /[\p{L}\p{N}]/u;
function pageLetters(source) {
  let text = "";
  const offsets = [];
  let index = 0;
  for (const char of source) {
    for (const part of char.normalize("NFKC").toLowerCase()) {
      if (LETTER.test(part)) {
        text += part;
        for (let unit = 0; unit < part.length; unit += 1) offsets.push(index);
      }
    }
    index += char.length;
  }
  return { text, offsets };
}
var MIN_EDGE = 6;
function findPassage(page, passage) {
  if (!passage) return [];
  const matches = [];
  for (let at = page.indexOf(passage); at >= 0; at = page.indexOf(passage, at + 1)) {
    matches.push({ start: at, end: at + passage.length, until: passage.length });
  }
  if (matches.length > 0) return matches;
  for (let size = Math.min(page.length, passage.length - 1); size >= MIN_EDGE; size -= 1) {
    if (page.endsWith(passage.slice(0, size))) {
      return [{ start: page.length - size, end: page.length, until: size }];
    }
  }
  return [];
}
function continuePassage(page, passage, from) {
  const rest = passage.slice(from);
  if (!rest || !page) return null;
  if (page.startsWith(rest)) return { start: 0, end: rest.length, until: passage.length };
  if (rest.startsWith(page)) return { start: 0, end: page.length, until: from + page.length };
  return null;
}
export {
  CMD_COLLECT_COPY,
  CMD_EDIT,
  CMD_FIND,
  CMD_FLASH_NOTE,
  CMD_FORGET_EDITS,
  CMD_GET_OUTLINE,
  CMD_GET_STATE,
  CMD_LOCATE_PASSAGES,
  CMD_NAVIGATE,
  CMD_PREVIEW_PAGE,
  CMD_RESTORE,
  CMD_SET_ACTIVE_NOTE,
  CMD_SET_BOOK_LANDMARKS,
  CMD_SET_BORDERLESS,
  CMD_SET_HIGHLIGHTER,
  CMD_SET_HIGHLIGHTS,
  CMD_SET_LOOK_STATE,
  CMD_SET_NOTE_CONTEXT,
  CMD_SET_PAGE_PICKS,
  CMD_SET_PAGE_PICK_STATE,
  CMD_SET_PAPER,
  CMD_SET_STRINGS,
  CMD_SET_THEME,
  CMD_SHOW_SPOT,
  CMD_SWAP_PAGES,
  CMD_VIEWER_ACTION,
  EDIT_TOOLS,
  EVT_BAR_KEY,
  EVT_BAR_STATE,
  EVT_COPY_COLLECTED,
  EVT_DOCUMENT_FAILED,
  EVT_DOCUMENT_READY,
  EVT_EDIT_STATE,
  EVT_EXPORT_PAGES,
  EVT_FIND_STATE,
  EVT_NOTE_ACTIVATE,
  EVT_NOTE_DISMISS,
  EVT_NOTE_SELECTION,
  EVT_OPEN_LINK,
  EVT_OUTLINE_LOADED,
  EVT_PAGES_SWAPPED,
  EVT_PAGE_PREVIEW,
  EVT_PASSAGES_LOCATED,
  EVT_POINTER_INSIDE,
  EVT_READING_SPOT,
  EVT_READY,
  EVT_REQUEST_EXERCISE_PAGES,
  EVT_RESTORE_COMPLETE,
  EVT_STATE_CHANGED,
  EVT_TOGGLE_CHAPTERS,
  PDF_BRIDGE_VERSION,
  PDF_VIEWER_ORIGIN,
  VIEWER_ACTIONS,
  bookSections,
  buildSelectionBoxes,
  buildTextLayerModel,
  clusterIntoLines,
  continuePassage,
  createNavigationGuard,
  edgePage,
  findPassage,
  findSentenceBounds,
  findWordBounds,
  formatPageRanges,
  groupSelectionLines,
  isBarKey,
  isBookLandmark,
  isCollectCopyCommand,
  isCollectedCopy,
  isEditCommand,
  isEditState,
  isFindRequest,
  isFindState,
  isLocatedPassages,
  isNavigateState,
  isOutlineNode,
  isPageList,
  isPageListPayload,
  isPagePicksCommand,
  isPagePreview,
  isPdfBorderless,
  isPdfFrameRect,
  isPdfNoteActivateEvent,
  isPdfNoteSelectionEvent,
  isPdfPaper,
  isPdfSelectionPayload,
  isPdfSelectionRect,
  isPdfSpot,
  isPdfSwapPages,
  isPdfViewState,
  isPdfViewerStrings,
  isPdfViewerTheme,
  isRecord,
  isViewerActionCommand,
  isViewerBarState,
  isWordCharacter,
  makeLayerRect,
  mergeSelectionRects,
  pageLetters,
  pageRuns,
  projectRectsToPage,
  resolvePageText,
  rifflePages,
  scrollToKeepLine,
  withVerticalBand
};
