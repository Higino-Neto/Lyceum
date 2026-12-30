import {
  isEditState,
  type EditState,
  CMD_COLLECT_COPY,
  EVT_COPY_COLLECTED,
  isCollectedCopy,
  type CollectedCopy,
  CMD_SET_BORDERLESS,
  CMD_SET_PAPER,
  CMD_VIEWER_ACTION,
  CMD_FIND,
  CMD_PREVIEW_PAGE,
  CMD_SET_HIGHLIGHTER,
  EVT_BAR_STATE,
  EVT_FIND_STATE,
  EVT_PAGE_PREVIEW,
  EVT_BAR_KEY,
  isBarKey,
  isFindState,
  isPagePreview,
  isViewerBarState,
  type BarKey,
  type FindState,
  type PagePreview,
  type ViewerBarState,
  CMD_SET_LOOK_STATE,
  CMD_SHOW_SPOT,
  CMD_SWAP_PAGES,
  CMD_LOCATE_PASSAGES,
  EVT_PASSAGES_LOCATED,
  EVT_PAGES_SWAPPED,
  EVT_READING_SPOT,
  isPdfSpot,
  isLocatedPassages,
  type LocatedPassage,
  type PdfSpot,
  EVT_NOTE_ACTIVATE,
  EVT_NOTE_DISMISS,
  EVT_POINTER_INSIDE,
  EVT_NOTE_SELECTION,
  CMD_FLASH_NOTE,
  CMD_SET_ACTIVE_NOTE,
  CMD_SET_NOTE_CONTEXT,
  isPdfNoteActivateEvent,
  isPdfNoteSelectionEvent,
  type PdfNoteActivateEvent,
  type PdfNoteSelectionEvent,
  EVT_DOCUMENT_FAILED,
  EVT_DOCUMENT_READY,
  EVT_OUTLINE_LOADED,
  EVT_READY,
  EVT_RESTORE_COMPLETE,
  EVT_STATE_CHANGED,
  EVT_TOGGLE_CHAPTERS,
  EVT_EXPORT_PAGES,
  EVT_OPEN_LINK,
  EVT_REQUEST_EXERCISE_PAGES,
  CMD_SET_PAGE_PICKS,
  CMD_SET_PAGE_PICK_STATE,
  isPageListPayload,
  CMD_GET_OUTLINE,
  CMD_NAVIGATE,
  CMD_RESTORE,
  CMD_SET_HIGHLIGHTS,
  CMD_SET_STRINGS,
  CMD_EDIT,
  CMD_FORGET_EDITS,
  EVT_EDIT_STATE,
  CMD_SET_THEME,
  isOutlineNode,
  isPdfViewerStrings,
  isPdfViewerTheme,
  isPdfViewState,
  isRecord,
  PDF_BRIDGE_VERSION,
  PDF_VIEWER_ORIGIN,
  type OutlineNode,
  type PdfViewState,
} from "../../../../core/pdf-reader-core/contract";

export {
  CMD_COLLECT_COPY,
  EVT_COPY_COLLECTED,
  CMD_SET_BORDERLESS,
  CMD_SET_PAPER,
  CMD_VIEWER_ACTION,
  CMD_FIND,
  CMD_PREVIEW_PAGE,
  CMD_SET_HIGHLIGHTER,
  EVT_BAR_STATE,
  EVT_FIND_STATE,
  EVT_PAGE_PREVIEW,
  EVT_BAR_KEY,
  CMD_SET_LOOK_STATE,
  CMD_SHOW_SPOT,
  CMD_SWAP_PAGES,
  CMD_LOCATE_PASSAGES,
  EVT_PASSAGES_LOCATED,
  EVT_PAGES_SWAPPED,
  EVT_READING_SPOT,
  CMD_SET_PAGE_PICKS,
  CMD_SET_PAGE_PICK_STATE,
  EVT_EXPORT_PAGES,
  EVT_OPEN_LINK,
  EVT_REQUEST_EXERCISE_PAGES,
  CMD_GET_OUTLINE,
  CMD_NAVIGATE,
  CMD_RESTORE,
  CMD_SET_HIGHLIGHTS,
  CMD_SET_STRINGS,
  CMD_EDIT,
  CMD_FORGET_EDITS,
  EVT_EDIT_STATE,
  CMD_SET_THEME,
  CMD_FLASH_NOTE,
  CMD_SET_ACTIVE_NOTE,
  CMD_SET_NOTE_CONTEXT,
  EVT_NOTE_ACTIVATE,
  EVT_NOTE_DISMISS,
  EVT_POINTER_INSIDE,
  EVT_NOTE_SELECTION,
  EVT_DOCUMENT_FAILED,
  EVT_DOCUMENT_READY,
  EVT_OUTLINE_LOADED,
  EVT_READY,
  EVT_RESTORE_COMPLETE,
  EVT_STATE_CHANGED,
  EVT_TOGGLE_CHAPTERS,
  PDF_BRIDGE_VERSION,
  PDF_VIEWER_ORIGIN,
  isPdfViewerStrings,
  isPdfViewerTheme,
};
export type {
  EditCommand,
  EditState,
  EditTool,
  CollectedCopy,
  CopyMark,
  BarKey,
  FindRequest,
  FindState,
  PagePreview,
  ViewerAction,
  ViewerBarState,
  OutlineNode,
  PdfNoteContext,
  PdfNoteHighlight,
  PdfSpot,
  PdfSelectionPayload,
  PdfViewerStrings,
  PdfViewerTheme,
  PdfViewState,
} from "../../../../core/pdf-reader-core/contract";

export type PdfViewerEvent =
  | { version: 1; type: typeof EVT_READY | typeof EVT_DOCUMENT_READY | typeof EVT_DOCUMENT_FAILED | typeof EVT_TOGGLE_CHAPTERS | typeof EVT_REQUEST_EXERCISE_PAGES }
  | { version: 1; type: typeof EVT_BAR_STATE; bar: ViewerBarState }
  | ({ version: 1; type: typeof EVT_COPY_COLLECTED } & CollectedCopy)
  | { version: 1; type: typeof EVT_EDIT_STATE; edit: EditState }
  | { version: 1; type: typeof EVT_FIND_STATE; find: FindState }
  | { version: 1; type: typeof EVT_PAGE_PREVIEW; preview: PagePreview }
  | { version: 1; type: typeof EVT_BAR_KEY; key: BarKey }
  | { version: 1; type: typeof EVT_READING_SPOT; spot: PdfSpot }
  | { version: 1; type: typeof EVT_PAGES_SWAPPED; url: string; failed?: boolean }
  | { version: 1; type: typeof EVT_PASSAGES_LOCATED; url: string; found: LocatedPassage[] }
  | { version: 1; type: typeof EVT_EXPORT_PAGES; pages: number[] }
  | { version: 1; type: typeof EVT_OPEN_LINK; url: string }
  | { version: 1; type: typeof EVT_STATE_CHANGED; state: PdfViewState }
  | { version: 1; type: typeof EVT_RESTORE_COMPLETE; state: PdfViewState | null }
  | ({ version: 1; type: typeof EVT_NOTE_SELECTION } & PdfNoteSelectionEvent)
  | { version: 1; type: typeof EVT_NOTE_DISMISS }
  | { version: 1; type: typeof EVT_POINTER_INSIDE; x: number; y: number }
  | ({ version: 1; type: typeof EVT_NOTE_ACTIVATE } & PdfNoteActivateEvent)
  | { version: 1; type: typeof EVT_OUTLINE_LOADED; outline: OutlineNode[]; requestId?: string; error?: boolean; message?: string };

function isOutlineList(value: unknown): value is OutlineNode[] {
  return Array.isArray(value) && value.every(isOutlineNode);
}

export function parsePdfViewerMessage(
  event: MessageEvent,
  viewerWindow: Window | null | undefined,
): PdfViewerEvent | null {
  if (!viewerWindow || event.source !== viewerWindow ||
      (event.origin !== PDF_VIEWER_ORIGIN && event.origin !== "null") ||
      !isRecord(event.data) || event.data.version !== PDF_BRIDGE_VERSION) {
    return null;
  }
  const data = event.data;
  switch (data.type) {
    case EVT_READY:
    case EVT_DOCUMENT_READY:
    case EVT_DOCUMENT_FAILED:
    case EVT_TOGGLE_CHAPTERS:
    case EVT_REQUEST_EXERCISE_PAGES:
      return data as PdfViewerEvent;
    case EVT_BAR_STATE:
      return isViewerBarState(data.bar) ? data as PdfViewerEvent : null;
    case EVT_COPY_COLLECTED:
      return isCollectedCopy(data) ? data as unknown as PdfViewerEvent : null;
    case EVT_EDIT_STATE:
      return isEditState(data.edit) ? data as PdfViewerEvent : null;
    case EVT_FIND_STATE:
      return isFindState(data.find) ? data as PdfViewerEvent : null;
    case EVT_PAGE_PREVIEW:
      return isPagePreview(data.preview) ? data as PdfViewerEvent : null;
    case EVT_BAR_KEY:
      return isBarKey(data.key) ? data as PdfViewerEvent : null;
    case EVT_READING_SPOT:
      return isPdfSpot(data.spot) ? data as PdfViewerEvent : null;
    case EVT_PAGES_SWAPPED:
      return typeof data.url === "string" ? data as PdfViewerEvent : null;
    case EVT_PASSAGES_LOCATED:
      return typeof data.url === "string" && isLocatedPassages(data.found) ? data as PdfViewerEvent : null;
    case EVT_OPEN_LINK:
      return typeof data.url === "string" && /^(https?|mailto):/i.test(data.url) ? data as PdfViewerEvent : null;
    case EVT_EXPORT_PAGES:
      return isPageListPayload(data) ? data as PdfViewerEvent : null;
    case EVT_STATE_CHANGED:
      return isPdfViewState(data.state) ? data as PdfViewerEvent : null;
    case EVT_RESTORE_COMPLETE:
      return data.state === null || isPdfViewState(data.state) ? data as PdfViewerEvent : null;
    case EVT_NOTE_SELECTION:
      return isPdfNoteSelectionEvent(data) ? data as unknown as PdfViewerEvent : null;
    case EVT_POINTER_INSIDE:
      return Number.isFinite(data.x) && Number.isFinite(data.y) ? data as PdfViewerEvent : null;
    case EVT_NOTE_DISMISS:
      return data as PdfViewerEvent;
    case EVT_NOTE_ACTIVATE:
      return isPdfNoteActivateEvent(data) ? data as unknown as PdfViewerEvent : null;
    case EVT_OUTLINE_LOADED:
      return isOutlineList(data.outline) ? data as PdfViewerEvent : null;
    default:
      return null;
  }
}

export function postToPdfViewer(
  viewerWindow: Window | null | undefined,
  type: string,
  payload: Record<string, unknown> = {},
): void {
  // Custom schemes may have opaque origins in Chromium. The receiver verifies
  // event.source, origin when available, version and message type.
  viewerWindow?.postMessage({ version: PDF_BRIDGE_VERSION, type, ...payload }, "*");
}