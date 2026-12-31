import { InfoHint } from "../../../components/ui/Tip";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import { Link2, Maximize2, Search, Trash2 } from "lucide-react";
import {
  filterNotes,
  noteDisplayTitle,
  withQuotesKept,
  withQuotesShown,
  type Note,
  type NoteAnchorInput,
  type NoteColor,
  type NoteSourceInput,
} from "../../../core/notes";
import { useTranslation } from "../../../i18n";
import { getLastNoteColor, rememberNoteColor } from "../notebookSession";
import { NOTE_SWATCHES } from "../noteColors";
import { useNoteActions, useNotesSnapshot } from "../useNotes";
import { NoteColorDots } from "./NoteColorDots";
import { placeNear, type ViewportRect } from "./floatingPosition";
import { toastWithUndo } from "./undoToast";

export interface SelectionDraft {
  source: NoteSourceInput;
  anchor: NoteAnchorInput;
}

interface QuickNotePopoverProps {
  rect: ViewportRect;
  /** A new note about a selection… */
  draft?: SelectionDraft | null;
  /** …or an existing note (clicked highlight). */
  noteId?: string | null;
  /** Pressed elsewhere, in a page whose presses do not reach this window. */
  dismissed?: boolean;
  onClose: () => void;
  onOpenInNotebook: (noteId: string) => void;
}

const SAVE_DELAY_MS = 450;

/**
 * The fastest way to write while reading: a small card next to the passage.
 * Enter saves, Shift+Enter breaks the line, Ctrl+Enter continues in the
 * Caderno, Esc or a click elsewhere closes and keeps what was typed.
 */
export function QuickNotePopover({ rect, draft, noteId, dismissed = false, onClose, onOpenInNotebook }: QuickNotePopoverProps) {
  const { t } = useTranslation();
  const actions = useNoteActions();
  const { snapshot } = useNotesSnapshot();
  const note = noteId ? snapshot.notes.find((candidate) => candidate.id === noteId) ?? null : null;
  const ref = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [text, setText] = useState(() => (note ? withQuotesShown(note.body, note.citations) : ""));
  const [color, setColor] = useState<NoteColor>(() => note?.color ?? getLastNoteColor());
  const [attaching, setAttaching] = useState(false);
  const [attachQuery, setAttachQuery] = useState("");
  const savedTextRef = useRef(text);
  const closedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setPosition(placeNear(rect, { width: element.offsetWidth, height: element.offsetHeight }));
  }, [rect, attaching]);

  useEffect(() => {
    textareaRef.current?.focus();
    const length = textareaRef.current?.value.length ?? 0;
    textareaRef.current?.setSelectionRange(length, length);
  }, []);

  const flushEdit = useCallback(async (value: string) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    if (!note || value === savedTextRef.current) return note;
    savedTextRef.current = value;
    try {
      return await actions.update(note.id, { body: withQuotesKept(value, note.citations) });
    } catch {
      toast.error(t("notes:errors.save"));
      return note;
    }
  }, [actions, note, t]);

  /** Saves and returns the note id (null when nothing was worth keeping). */
  const commit = useCallback(async (options: { keepEmpty?: boolean } = {}): Promise<string | null> => {
    if (note) {
      await flushEdit(text);
      return note.id;
    }
    if (!draft) return null;
    if (!text.trim() && !options.keepEmpty) return null;
    try {
      rememberNoteColor(color);
      const created = await actions.create({ source: draft.source, body: text, color, anchors: [draft.anchor] });
      return created.id;
    } catch {
      toast.error(t("notes:errors.save"));
      return null;
    }
  }, [actions, color, draft, flushEdit, note, t, text]);

  const close = useCallback(async () => {
    if (closedRef.current) return;
    closedRef.current = true;
    await commit();
    onClose();
  }, [commit, onClose]);

  const openInNotebook = useCallback(async () => {
    if (closedRef.current) return;
    closedRef.current = true;
    const id = await commit({ keepEmpty: true });
    onClose();
    if (id) onOpenInNotebook(id);
  }, [commit, onClose, onOpenInNotebook]);

  useEffect(() => {
    if (dismissed) void close();
  }, [close, dismissed]);

  // Click outside closes (and saves). Reader iframes swallow clicks, so a
  // window blur (focus moved into an iframe) counts as outside too.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) void close();
    };
    const onBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) void close();
      }, 0);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [close]);

  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
  }, []);

  const onTextChange = (value: string) => {
    setText(value);
    if (!note) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => void flushEdit(value), SAVE_DELAY_MS);
  };

  const changeColor = (next: NoteColor) => {
    setColor(next);
    rememberNoteColor(next);
    if (note) void actions.update(note.id, { color: next }).catch(() => toast.error(t("notes:errors.save")));
  };

  const removeNote = async () => {
    if (!note) return;
    closedRef.current = true;
    onClose();
    try {
      await actions.remove(note.id);
      toastWithUndo(t("notes:toasts.deleted"), () => void actions.restore(note.id));
    } catch {
      toast.error(t("notes:errors.delete"));
    }
  };

  const attachCandidates = useMemo(() => {
    if (!attaching || !draft) return [];
    const pool = snapshot.notes.filter((candidate) => candidate.sourceKey === draft.source.key || candidate.anchors.some((anchor) => anchor.sourceKey === draft.source.key));
    const others = snapshot.notes.filter((candidate) => !pool.includes(candidate));
    return filterNotes([...pool, ...others], { query: attachQuery, kind: "written" }).slice(0, 8);
  }, [attachQuery, attaching, draft, snapshot.notes]);

  const attachTo = async (target: Note) => {
    if (!draft || closedRef.current) return;
    closedRef.current = true;
    try {
      await actions.addAnchor(target.id, draft.anchor, draft.source);
      if (text.trim()) {
        await actions.update(target.id, { body: target.body.trim() ? `${target.body.trimEnd()}\n\n${text}` : text });
      }
      toast.success(t("notes:toasts.attached", { title: noteDisplayTitle(target, 40) }));
    } catch {
      toast.error(t("notes:errors.save"));
    }
    onClose();
  };

  const excerpt = note?.anchors[0]?.excerpt ?? draft?.anchor.excerpt ?? null;

  return createPortal(
    <div
      ref={ref}
      data-note-floating
      role="dialog"
      aria-label={note ? t("notes:quick.editTitle") : t("notes:quick.newTitle")}
      className="fixed z-[70] w-[340px] max-w-[calc(100vw-16px)] overflow-hidden rounded-lg border border-border-strong bg-surface text-sm text-foreground shadow-2xl"
      style={position ? { left: position.left, top: position.top } : { left: -9999, top: -9999 }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (attaching) setAttaching(false);
          else void close();
        }
      }}
    >
      <div className="h-1" style={{ backgroundColor: NOTE_SWATCHES[color] }} />
      {excerpt && (
        <p className="line-clamp-2 border-b border-border px-3 py-2 text-xs italic text-foreground-muted">“{excerpt}”</p>
      )}
      {note?.title && <p className="px-3 pt-2 text-xs font-semibold text-foreground">{note.title}</p>}

      {attaching ? (
        <div className="p-2">
          <label className="flex items-center gap-2 rounded-md border border-input-border bg-input px-2">
            <Search size={14} className="text-foreground-subtle" />
            <input
              autoFocus
              value={attachQuery}
              onChange={(event) => setAttachQuery(event.target.value)}
              placeholder={t("notes:quick.attachSearch")}
              className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-input-placeholder"
              onKeyDown={(event) => {
                if (event.key === "Enter" && attachCandidates[0]) {
                  event.preventDefault();
                  void attachTo(attachCandidates[0]);
                }
              }}
            />
          </label>
          <ul className="mt-1 max-h-56 overflow-y-auto">
            {attachCandidates.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  onClick={() => void attachTo(candidate)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-muted"
                >
                  <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[candidate.color] }} />
                  <span className="truncate">{noteDisplayTitle(candidate, 70)}</span>
                  <span className="ml-auto flex-shrink-0 text-[11px] text-foreground-subtle">{candidate.anchors.length}</span>
                </button>
              </li>
            ))}
            {attachCandidates.length === 0 && (
              <li className="px-2 py-3 text-center text-xs text-foreground-subtle">{t("notes:quick.attachEmpty")}</li>
            )}
          </ul>
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void openInNotebook();
            } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void close();
            }
          }}
          placeholder={note ? t("notes:quick.editPlaceholder") : t("notes:quick.placeholder")}
          rows={Math.min(10, Math.max(3, text.split("\n").length + 1))}
          className="block w-full resize-none bg-transparent px-3 py-2.5 leading-relaxed outline-none placeholder:text-input-placeholder"
        />
      )}

      <div className="flex items-center gap-1 border-t border-border px-1.5 py-1">
        <NoteColorDots size="sm" value={color} onChange={changeColor} />
        {!note && !attaching && <InfoHint text={t("notes:quick.hint")} />}
        <div className="ml-auto flex items-center">
          {!note && draft && (
            <button
              type="button"
              onClick={() => setAttaching((value) => !value)}
              title={t("notes:quick.attach")}
              aria-label={t("notes:quick.attach")}
              aria-pressed={attaching}
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-surface-muted ${attaching ? "text-primary" : "text-foreground-muted"}`}
            >
              <Link2 size={14} />
            </button>
          )}
          {note && (
            <button
              type="button"
              onClick={() => void removeNote()}
              title={t("notes:actions.delete")}
              aria-label={t("notes:actions.delete")}
              className="flex h-7 w-7 items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-destructive-muted hover:text-destructive"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void openInNotebook()}
            title={`${t("notes:quick.openInNotebook")} (Ctrl+Enter)`}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <Maximize2 size={13} />
            {t("notes:quick.openInNotebook")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
