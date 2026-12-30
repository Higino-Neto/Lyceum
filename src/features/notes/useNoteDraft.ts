import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { isHighlightOnly, type Note, type NoteSourceInput, type UpdateNoteInput } from "../../core/notes";
import { translate } from "../../i18n";
import { useNoteActions } from "./useNotes";

const SAVE_DELAY_MS = 500;

/**
 * The text of a note being written. It saves by itself half a second after the
 * last key and when the note is left. A new note only comes to exist when
 * something is written in it, linked to it or quoted.
 */
export function useNoteDraft(note: Note, isNew: boolean, source: NoteSourceInput | null) {
  const actions = useNoteActions();
  const [title, setTitleState] = useState(note.title ?? "");
  const [body, setBodyState] = useState(note.body);
  const latest = useRef({ title, body });
  const saved = useRef({ title, body });
  const timer = useRef<number | null>(null);
  const exists = useRef(!isNew);
  const noteRef = useRef(note);
  noteRef.current = note;
  // One change at a time, in order: a new note must exist before it is changed.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const send = useCallback((input: UpdateNoteInput): Promise<void> => {
    const { id, color, tags } = noteRef.current;
    const creates = !exists.current;
    exists.current = true;
    const work = queue.current.then(async () => {
      if (creates) await actions.create({ id, source, color, tags, ...input });
      else await actions.update(id, input);
    });
    queue.current = work.catch(() => {
      if (creates) exists.current = false;
      if (input.body !== undefined) saved.current = { title: "\u0000", body: "\u0000" };
      toast.error(translate("notes:errors.save"));
    });
    return work;
  }, [actions, source]);

  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const next = latest.current;
    if (next.title === saved.current.title && next.body === saved.current.body) return;
    if (!exists.current && !next.title.trim() && !next.body.trim()) return;
    saved.current = { ...next };
    const { color, anchors } = noteRef.current;
    // The first words on a passage nobody coloured give it a paper.
    const first = color === "none" && anchors.length > 0 && isHighlightOnly(noteRef.current) && Boolean(next.title.trim() || next.body.trim());
    void send({ ...next, ...(first ? { color: "yellow" as const } : {}) }).catch(() => undefined);
  }, [send]);

  const write = useCallback((change: Partial<{ title: string; body: string }>) => {
    latest.current = { ...latest.current, ...change };
    if (change.title !== undefined) setTitleState(change.title);
    if (change.body !== undefined) setBodyState(change.body);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  /** Saves what there is, making the note if it does not exist yet. */
  const settle = useCallback(async () => {
    flush();
    if (!exists.current) await send({ ...latest.current });
    await queue.current;
  }, [flush, send]);

  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [flush]);

  // Changes from elsewhere (an undo, the reader) when nothing waits to be saved.
  useEffect(() => {
    if (timer.current) return;
    const outside = { title: note.title ?? "", body: note.body };
    if (outside.title === saved.current.title.replace(/\s+/g, " ").trim() && outside.body === saved.current.body) return;
    if (!exists.current) return;
    latest.current = outside;
    saved.current = { ...outside };
    setTitleState(outside.title);
    setBodyState(outside.body);
  }, [note.body, note.title]);

  return { title, body, latest, write, send, settle, exists };
}
