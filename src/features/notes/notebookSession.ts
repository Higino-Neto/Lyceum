import { useSyncExternalStore } from "react";
import { DEFAULT_NOTE_COLOR, isNoteColor, type NoteAnchor, type NoteColor } from "../../core/notes";

/**
 * Small in-memory state shared by the readers and the Caderno (they live in
 * different panes and do not share a React tree below the workspace):
 * - which note the Caderno has open (readers offer "attach to it");
 * - a note the Caderno should open next (asked from a reader);
 * - passages a reader should scroll to (asked from the Caderno).
 */
interface SessionState {
  activeNoteId: string | null;
  /** Bumps when the Caderno is asked to focus a note (even the same one again). */
  focusRequest: { noteId: string; nonce: number; edit: boolean } | null;
  notebookVisible: boolean;
}

export interface RevealRequest {
  sourceKey: string;
  anchor: NoteAnchor;
  nonce: number;
}

let state: SessionState = { activeNoteId: null, focusRequest: null, notebookVisible: false };
const listeners = new Set<() => void>();
const pendingReveals = new Map<string, RevealRequest>();
const revealListeners = new Set<(request: RevealRequest) => void>();
let nonce = 0;

function emit(next: Partial<SessionState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNotebookSession(): SessionState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function getNotebookSession(): SessionState {
  return state;
}

export function setActiveNote(noteId: string | null) {
  if (state.activeNoteId !== noteId) emit({ activeNoteId: noteId });
}

export function setNotebookVisible(visible: boolean) {
  if (state.notebookVisible !== visible) emit({ notebookVisible: visible });
}

/** Asks the Caderno to open (and optionally start editing) a note. */
export function requestNoteFocus(noteId: string, edit = true) {
  nonce += 1;
  emit({ focusRequest: { noteId, nonce, edit } });
}

/**
 * Asks the reader showing `sourceKey` to bring a passage into view. The
 * request waits if that reader is still opening.
 */
export function requestReveal(anchor: NoteAnchor) {
  nonce += 1;
  const request: RevealRequest = { sourceKey: anchor.sourceKey, anchor, nonce };
  pendingReveals.set(anchor.sourceKey, request);
  revealListeners.forEach((listener) => listener(request));
}

/** Readers call this once ready; returns and clears a pending request for their source. */
export function takePendingReveal(sourceKey: string): RevealRequest | null {
  const request = pendingReveals.get(sourceKey) ?? null;
  pendingReveals.delete(sourceKey);
  return request;
}

export function subscribeReveals(listener: (request: RevealRequest) => void) {
  revealListeners.add(listener);
  return () => {
    revealListeners.delete(listener);
  };
}

const LAST_COLOR_KEY = "lyceum_notes_last_color";

export function getLastNoteColor(): NoteColor {
  try {
    const value = window.localStorage.getItem(LAST_COLOR_KEY);
    return isNoteColor(value) ? value : DEFAULT_NOTE_COLOR;
  } catch {
    return DEFAULT_NOTE_COLOR;
  }
}

export function rememberNoteColor(color: NoteColor) {
  try {
    window.localStorage.setItem(LAST_COLOR_KEY, color);
  } catch {
    /* Remembering the colour is a convenience. */
  }
}
