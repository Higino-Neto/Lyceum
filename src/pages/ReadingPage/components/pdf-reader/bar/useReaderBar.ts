import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NoteColor } from "../../../../../core/notes";
import { getLastNoteColor, rememberNoteColor } from "../../../../../features/notes/notebookSession";
import {
  CMD_FIND,
  CMD_PREVIEW_PAGE,
  CMD_EDIT,
  CMD_SET_HIGHLIGHTER,
  CMD_VIEWER_ACTION,
  EVT_BAR_KEY,
  EVT_BAR_STATE,
  EVT_DOCUMENT_READY,
  EVT_EDIT_STATE,
  EVT_FIND_STATE,
  EVT_PAGE_PREVIEW,
  type EditCommand,
  type EditState,
  type FindRequest,
  type FindState,
  type PagePreview,
  type PdfViewerEvent,
  type ViewerAction,
  type ViewerBarState,
} from "../pdfBridgeProtocol";

const NO_EDIT: EditState = { tool: null, canUndo: false, canRedo: false, selected: false, kind: null, color: null, size: null };

type Post = (type: string, payload?: Record<string, unknown>) => void;

/** State of the reader bar, kept in step with the viewer frame. */
export function useReaderBar(postToViewer: Post, documentKey: string) {
  const [bar, setBar] = useState<ViewerBarState | null>(null);
  const [preview, setPreview] = useState<PagePreview | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findState, setFindState] = useState<FindState | null>(null);
  const [findFocus, setFindFocus] = useState(0);
  const [pageFocus, setPageFocus] = useState(0);
  const [saveRequest, setSaveRequest] = useState(0);
  const [printRequest, setPrintRequest] = useState(0);
  const [marking, setMarking] = useState(false);
  const [color, setColor] = useState<NoteColor>(getLastNoteColor);
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState<EditState>(NO_EDIT);
  const previewId = useRef(0);

  useEffect(() => {
    setBar(null);
    setPreview(null);
    setFindOpen(false);
    setFindState(null);
    setMarking(false);
    setEditing(false);
    setEdit(NO_EDIT);
  }, [documentKey]);

  const act = useCallback((action: ViewerAction) => postToViewer(CMD_VIEWER_ACTION, { action }), [postToViewer]);
  const go = useCallback((text: string) => postToViewer(CMD_VIEWER_ACTION, { action: "go", text }), [postToViewer]);
  const requestPreview = useCallback((text: string) => {
    previewId.current += 1;
    postToViewer(CMD_PREVIEW_PAGE, { id: previewId.current, text });
    return previewId.current;
  }, [postToViewer]);

  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindFocus((value) => value + 1);
  }, []);
  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindState(null);
    postToViewer(CMD_FIND, { close: true });
  }, [postToViewer]);
  const find = useCallback((request: FindRequest) => postToViewer(CMD_FIND, { ...request }), [postToViewer]);

  const syncFrame = useCallback(() => {
    postToViewer(CMD_SET_HIGHLIGHTER, { active: marking && !editing });
  }, [editing, marking, postToViewer]);
  useEffect(() => {
    syncFrame();
  }, [syncFrame]);

  const sendEdit = useCallback((command: EditCommand) => postToViewer(CMD_EDIT, { ...command }), [postToViewer]);
  const openEdit = useCallback((active: boolean) => {
    setEditing(active);
    if (active) setMarking(false);
    sendEdit({ tool: active ? "select" : null });
  }, [sendEdit]);
  const pickColor = useCallback((next: NoteColor) => {
    rememberNoteColor(next);
    setColor(next);
  }, []);

  const handleEvent = useCallback((event: PdfViewerEvent) => {
    if (event.type === EVT_BAR_STATE) setBar(event.bar);
    else if (event.type === EVT_EDIT_STATE) setEdit(event.edit);
    else if (event.type === EVT_FIND_STATE) setFindState(event.find);
    else if (event.type === EVT_PAGE_PREVIEW) setPreview(event.preview);
    else if (event.type === "lyceum-pdfjs:ready" || event.type === EVT_DOCUMENT_READY) syncFrame();
    else if (event.type === EVT_BAR_KEY) {
      if (event.key === "find") openFind();
      else if (event.key === "page") setPageFocus((value) => value + 1);
      else if (event.key === "save") setSaveRequest((value) => value + 1);
      else if (event.key === "print") setPrintRequest((value) => value + 1);
      else if (findOpen) closeFind();
      else setMarking(false);
    }
  }, [closeFind, findOpen, openFind, syncFrame]);

  return useMemo(() => ({
    bar, preview, act, go, requestPreview, handleEvent, pageFocus, saveRequest, printRequest, color, setColor,
    find: { open: findOpen, state: findState, focusRequest: findFocus, onOpen: openFind, onFind: find, onClose: closeFind },
    highlighter: { active: marking, color, onToggle: () => setMarking((value) => !value), onColor: pickColor },
    editing: { active: editing, onChange: openEdit, state: edit, send: sendEdit },
  }), [act, bar, closeFind, color, edit, editing, openEdit, sendEdit, find, findFocus, findOpen, findState, go, handleEvent, marking, openFind, pageFocus, pickColor, preview, requestPreview, saveRequest, printRequest]);
}
