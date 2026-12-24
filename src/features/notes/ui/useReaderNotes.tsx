import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { noteDisplayTitle, type Note, type NoteColor, type NoteSourceInput } from "../../../core/notes";
import { useTranslation } from "../../../i18n";
import {
  getLastNoteColor,
  rememberNoteColor,
  subscribeReveals,
  takePendingReveal,
  useNotebookSession,
  type RevealRequest,
} from "../notebookSession";
import { useNoteActions, useNotesSnapshot, useSourceNotes } from "../useNotes";
import { useNotebookControls } from "../useNotebookControls";
import { QuickNotePopover, type SelectionDraft } from "./QuickNotePopover";
import type { ViewportRect } from "./floatingPosition";

export type { SelectionDraft };

interface PopoverState {
  rect: ViewportRect;
  draft?: SelectionDraft;
  noteId?: string;
}

export interface ReaderNotes {
  /** Notes of this source (for highlights, markers and the book edge). */
  notes: Note[];
  /** One click: highlight the selection in a colour (a note without text). */
  highlight: (draft: SelectionDraft, color?: NoteColor) => Promise<void>;
  /** Opens the quick note card for a selection. */
  startNote: (draft: SelectionDraft, rect: ViewportRect) => void;
  /** Opens the quick note card of an existing note (clicked highlight or marker). */
  activateNote: (noteId: string, rect: ViewportRect) => void;
  /** The note open in a visible Caderno, offered as an attach target. */
  attachTarget: { id: string; title: string } | null;
  attachToActive: (draft: SelectionDraft) => Promise<void>;
  /** Render this somewhere inside the reader (portals to the body). */
  overlay: ReactNode;
  popoverOpen: boolean;
  /** The note open in the popover. */
  openNoteId: string | null;
  /** Closes the popover, keeping what was written. */
  dismissNote: () => void;
}

/**
 * Everything a reader needs to take notes: one hook per reader, whatever its
 * format. The reader only turns selections into drafts and draws highlights.
 */
export function useReaderNotes(source: NoteSourceInput | null, onReveal?: (request: RevealRequest) => void): ReaderNotes {
  const { t } = useTranslation();
  const notes = useSourceNotes(source?.key);
  const { snapshot } = useNotesSnapshot();
  const actions = useNoteActions();
  const session = useNotebookSession();
  const { openNote } = useNotebookControls();
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const onRevealRef = useRef(onReveal);
  onRevealRef.current = onReveal;

  const highlight = useCallback(async (draft: SelectionDraft, color?: NoteColor) => {
    const chosen = color ?? getLastNoteColor();
    rememberNoteColor(chosen);
    try {
      await actions.create({ source: draft.source, color: chosen, anchors: [draft.anchor] });
    } catch {
      toast.error(t("notes:errors.save"));
    }
  }, [actions, t]);

  const startNote = useCallback((draft: SelectionDraft, rect: ViewportRect) => setPopover({ draft, rect }), []);
  const activateNote = useCallback((noteId: string, rect: ViewportRect) => setPopover({ noteId, rect }), []);
  const [dismissed, setDismissed] = useState<PopoverState | null>(null);
  const popoverRef = useRef(popover);
  popoverRef.current = popover;
  const dismissNote = useCallback(() => setDismissed(popoverRef.current), []);

  const activeNote = session.notebookVisible && session.activeNoteId
    ? snapshot.notes.find((note) => note.id === session.activeNoteId) ?? null
    : null;
  const attachTarget = useMemo(
    () => (activeNote ? { id: activeNote.id, title: noteDisplayTitle(activeNote, 36) || t("notes:untitled") } : null),
    [activeNote, t],
  );

  const attachToActive = useCallback(async (draft: SelectionDraft) => {
    if (!attachTarget) return;
    try {
      await actions.addAnchor(attachTarget.id, draft.anchor, draft.source);
      toast.success(t("notes:toasts.attached", { title: attachTarget.title }));
    } catch {
      toast.error(t("notes:errors.save"));
    }
  }, [actions, attachTarget, t]);

  // Passages asked for by the Caderno: now, or as soon as this reader exists.
  const sourceKey = source?.key;
  useEffect(() => {
    if (!sourceKey || !onRevealRef.current) return;
    const pending = takePendingReveal(sourceKey);
    if (pending) onRevealRef.current(pending);
    return subscribeReveals((request) => {
      if (request.sourceKey !== sourceKey) return;
      takePendingReveal(sourceKey);
      onRevealRef.current?.(request);
    });
  }, [sourceKey]);

  const overlay = popover ? (
    <QuickNotePopover
      key={popover.noteId ?? popover.draft?.anchor.position ?? "draft"}
      rect={popover.rect}
      draft={popover.draft}
      noteId={popover.noteId}
      dismissed={dismissed === popover}
      // It closes once saved, when another may be open already.
      onClose={() => setPopover((current) => (current === popover ? null : current))}
      onOpenInNotebook={(noteId) => openNote(noteId)}
    />
  ) : null;

  return { notes, highlight, startNote, activateNote, attachTarget, attachToActive, overlay, popoverOpen: Boolean(popover), openNoteId: popover?.noteId ?? null, dismissNote };
}
