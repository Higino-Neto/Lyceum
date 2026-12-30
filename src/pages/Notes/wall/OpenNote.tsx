import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import { Bold, BookOpen, Italic, Link2, List, Maximize2, Minimize2, Plus, Quote, Trash2, X } from "lucide-react";
import Popover from "../../../components/ui/Popover";
import {
  citedIn, isHighlightOnly, linkedNoteIds, NOTE_COLORS, noteDisplayTitle, normalizeTags, shownPassage,
  type Note, type NoteAnchor, type NoteLink, type NoteSourceInput,
} from "../../../core/notes";
import { NoteTextEditor, type LinkDraft, type NoteTextHandle } from "../../../features/notes/editor/NoteTextEditor";
import type { QuotationHost } from "../../../features/notes/editor/livePreview";
import { toastWithUndo } from "../../../features/notes/ui/undoToast";
import { anchorLabel } from "../../../features/notes/ui/notebook/format";
import { useNoteActions } from "../../../features/notes/useNotes";
import { useNoteDraft } from "../../../features/notes/useNoteDraft";
import { useTranslation } from "../../../i18n";
import { linkCandidates } from "./linkCandidates";
import { LinkOption, LinkPicker } from "./LinkPicker";

export interface OpenNoteHandle {
  /** Quotes the passage of another note, under a point of the screen or at the caret. */
  quote(note: Note, point?: { x: number; y: number }): void;
}

export interface OpenNoteProps {
  note: Note;
  isNew: boolean;
  source: NoteSourceInput | null;
  /** The book of the wall. */
  sourceKey: string | null;
  allNotes: Note[];
  links: NoteLink[];
  titleOf: (key: string) => string;
  canRead: (key: string) => boolean;
  onRead: (note: Note, anchor: NoteAnchor) => void;
  onOpenNote: (note: Note) => void;
  /** Whether the caret goes to the note now: only when it opens. */
  takeFocus: () => boolean;
  onClose: () => void;
  /** The note stops being there. */
  onGone: () => void;
  picking: boolean;
  onPicking: (picking: boolean) => void;
  wide: boolean;
  onWide: (wide: boolean) => void;
}

interface OpenNotePlace {
  spot: { row: number; column: number };
  span: number;
  /** Side of a closed note and the space between two. */
  size: { note: number; gap: number };
}

/** Notes only ask for a passage of another one through this kind of drag. */
export const NOTE_DRAG = "application/x-lyceum-note";
const MIN_ROWS = 2;

const passageOf = ({ sourceKey, locator, excerpt, position, page, chapter }: NoteAnchor) => ({ sourceKey, locator, excerpt, position, page, chapter });

/**
 * A note grown in its own place on the wall, to be read and written. It takes
 * as many rows as its text needs, so nothing ever scrolls inside of it.
 */
export const OpenNote = forwardRef<OpenNoteHandle, OpenNoteProps & OpenNotePlace>(function OpenNote({
  note, isNew, source, sourceKey, allNotes, links, titleOf, canRead, onRead, onOpenNote, takeFocus, onClose, onGone,
  picking, onPicking, wide, onWide, spot, span, size,
}, ref) {
  const { t, i18n } = useTranslation();
  const actions = useNoteActions();
  const draft = useNoteDraft(note, isNew, source);
  const { title, body, write, send, settle, latest, exists } = draft;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const footRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const editorRef = useRef<NoteTextHandle | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const [linkIndex, setLinkIndex] = useState(0);
  const noteRef = useRef(note);
  noteRef.current = note;

  const hasPassage = note.anchors.length > 0;
  // As it was when it opened: nothing changes places under the hands of who writes.
  const [passageFirst] = useState(() => hasPassage && isHighlightOnly(note));
  const [withTitle] = useState(() => !hasPassage || Boolean(note.title));

  const failed = useCallback(() => toast.error(t("notes:errors.save")), [t]);

  // As many rows of the wall as the text asks for.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const text = textRef.current;
    const foot = footRef.current;
    if (!root || !text || !foot) return;
    const fit = () => {
      const height = text.offsetHeight + foot.offsetHeight;
      root.style.gridRowEnd = `span ${Math.max(MIN_ROWS, Math.ceil((height + size.gap) / (size.note + size.gap)))}`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(text);
    observer.observe(foot);
    return () => observer.disconnect();
  }, [size.gap, size.note]);

  const takeFocusRef = useRef(takeFocus);
  takeFocusRef.current = takeFocus;
  useEffect(() => {
    if (!takeFocusRef.current()) return;
    if (withTitle && !hasPassage && !latest.current.title && !latest.current.body) titleRef.current?.focus({ preventScroll: true });
    else editorRef.current?.focus(withTitle && !hasPassage && latest.current.body.length > 200 ? "start" : "end");
  }, [hasPassage, latest, withTitle]);

  // Quotations taken out of the text leave with the note.
  useEffect(() => () => {
    if (!exists.current) return;
    const kept = new Set(latest.current.body.split("\n").map(citedIn));
    for (const { id } of noteRef.current.citations) if (!kept.has(id)) void actions.removeAnchor(id).catch(() => undefined);
  }, [actions, exists, latest]);

  const { citations } = note;
  const quotations = useMemo<QuotationHost>(() => {
    const byId = new Map(citations.map((passage) => [passage.id, passage]));
    return {
      find: (id) => {
        const passage = byId.get(id);
        return passage && {
          text: passage.excerpt ?? "",
          from: [titleOf(passage.sourceKey), passage.page ? t("notes:anchor.page", { page: passage.page }) : ""].filter(Boolean).join(" · "),
        };
      },
      read: (id) => {
        const passage = byId.get(id);
        if (passage) onRead(noteRef.current, passage);
      },
      readLabel: t("notes:wall.readInBook"),
      removeLabel: t("notes:wall.removePassage"),
    };
  }, [citations, onRead, t, titleOf]);

  const quote = useCallback((from: Note, point?: { x: number; y: number }) => {
    const passage = shownPassage(from, sourceKey);
    if (!passage?.excerpt || from.id === note.id) return;
    void (async () => {
      try {
        await settle();
        const citation = await actions.cite(note.id, passageOf(passage));
        editorRef.current?.quote(citation.id, point);
      } catch {
        failed();
      }
    })();
  }, [actions, failed, note.id, settle, sourceKey]);
  useImperativeHandle(ref, () => ({ quote }), [quote]);

  const linked = useMemo(() => {
    const ids = new Set(linkedNoteIds(links, note.id));
    return allNotes.filter(({ id }) => ids.has(id));
  }, [allNotes, links, note.id]);
  const linkable = useMemo(() => {
    const taken = new Set([note.id, ...linked.map(({ id }) => id)]);
    return allNotes.filter(({ id }) => !taken.has(id));
  }, [allNotes, linked, note.id]);
  const offered = useMemo(
    () => (linkDraft ? linkCandidates(allNotes.filter(({ id }) => id !== note.id), linkDraft.query, 6) : []),
    [allNotes, linkDraft, note.id],
  );
  const link = async (target: Note) => {
    try {
      await settle();
      await actions.link(note.id, target.id);
    } catch {
      failed();
    }
  };
  const takeOffer = (target: Note | undefined) => {
    if (!linkDraft || !target) return;
    // What closes a link cannot be in the name of one.
    const name = noteDisplayTitle(target, 80).replace(/[[\]|]/g, "");
    editorRef.current?.replace(linkDraft.from, linkDraft.to, `[[${name}]]`);
    setLinkDraft(null);
    void link(target);
  };

  const setTags = (tags: string[]) => void send({ tags: normalizeTags(tags) }).catch(() => undefined);

  const written = Boolean(title.trim() || body.trim());
  const erase = async () => {
    const before = { ...latest.current };
    if (!exists.current && !written) {
      onGone();
      return;
    }
    try {
      await settle();
      if (hasPassage && written) await actions.update(note.id, { title: "", body: "" });
      else await actions.remove(note.id);
      onGone();
      if (hasPassage && written) toastWithUndo(t("notes:wall.textDeleted"), () => void actions.update(note.id, before).catch(failed));
      else toastWithUndo(t("notes:toasts.deleted"), () => void actions.restore(note.id).catch(failed));
    } catch {
      toast.error(t("notes:errors.delete"));
    }
  };

  const removePassage = async (anchor: NoteAnchor) => {
    try {
      await actions.removeAnchor(anchor.id);
      toastWithUndo(t("notes:toasts.passageRemoved"), () => void actions.addAnchor(note.id, passageOf(anchor)).catch(failed));
    } catch {
      failed();
    }
  };

  const anchors = [...note.anchors].sort((a, b) => a.position - b.position);
  const main = shownPassage(note, sourceKey);
  const created = new Date(note.createdAt);
  const day = created.toLocaleDateString(i18n.language, { day: "numeric", month: "long", year: created.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  const place = [main && anchors.length === 1 ? anchorLabel(main) : "", day].filter(Boolean).join(" · ");
  const eraseLabel = !hasPassage ? t("notes:wall.delete") : written ? t("notes:wall.deleteText") : t("notes:wall.deletePassage");

  const passages = hasPassage && (
    <div className={`open-note-passages ${passageFirst ? "" : "open-note-below"}`}>
      {anchors.map((anchor) => (
        <figure key={anchor.id}>
          <blockquote>{anchor.excerpt?.trim() || t("notes:untitled")}</blockquote>
          {anchors.length > 1 && (
            <figcaption>
              <span className="min-w-0 flex-1 truncate">{anchorLabel(anchor)}</span>
              {canRead(anchor.sourceKey) && <PaperButton label={t("notes:wall.readInBook")} onClick={() => onRead(note, anchor)}><BookOpen size={17} /></PaperButton>}
              <PaperButton label={t("notes:wall.removePassage")} onClick={() => void removePassage(anchor)}><X size={17} /></PaperButton>
            </figcaption>
          )}
        </figure>
      ))}
    </div>
  );

  const style: CSSProperties & Record<"--paper", string> = {
    "--paper": `var(--paper-${note.color})`,
    gridColumn: `${spot.column + 1} / span ${span}`,
    gridRowStart: spot.row + 1,
  };

  return (
    <div
      ref={rootRef}
      data-note={note.id}
      data-open=""
      role="group"
      aria-label={t("notes:wall.openNote")}
      style={style}
      className="open-note"
      onMouseDown={(event) => {
        // The empty paper is a place to write too.
        if ((event.target as HTMLElement).closest("button, input, textarea, .cm-editor, .open-note-passages, .note-chips")) return;
        event.preventDefault();
        editorRef.current?.focus("end");
      }}
      onDragOverCapture={(event) => {
        if (!event.dataTransfer.types.includes(NOTE_DRAG)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDropCapture={(event) => {
        const id = event.dataTransfer.getData(NOTE_DRAG);
        if (!id) return;
        event.preventDefault();
        event.stopPropagation();
        const from = allNotes.find((candidate) => candidate.id === id);
        if (from) quote(from, { x: event.clientX, y: event.clientY });
      }}
    >
      <div ref={textRef} className="open-note-text">
        {passageFirst && passages}
        <div className={hasPassage ? "open-note-thought" : "open-note-written"}>
          {withTitle && (
            <textarea
              ref={titleRef}
              rows={1}
              value={title}
              maxLength={300}
              onChange={(event) => write({ title: event.target.value.replace(/\n/g, " ") })}
              onKeyDown={(event) => {
                const { selectionStart, value } = event.currentTarget;
                if (event.key === "Enter" || (event.key === "ArrowDown" && selectionStart === value.length)) {
                  event.preventDefault();
                  editorRef.current?.focus("start");
                }
              }}
              placeholder={body.trim() ? t("notes:wall.title") : t("notes:wall.start")}
              aria-label={t("notes:wall.title")}
              className="open-note-title"
            />
          )}
          <NoteTextEditor
            ref={editorRef}
            value={body}
            onChange={(next) => write({ body: next })}
            label={t("notes:wall.text")}
            placeholder={hasPassage ? t("notes:wall.thought") : title.trim() ? t("notes:quick.editPlaceholder") : ""}
            quotations={quotations}
            onLeaveUp={withTitle ? () => titleRef.current?.focus({ preventScroll: true }) : undefined}
            onLinkDraft={(next) => {
              setLinkDraft((now) => {
                if (now?.query !== next?.query) setLinkIndex(0);
                return next;
              });
            }}
            onDraftKey={(key) => {
              if (!linkDraft || offered.length === 0) return false;
              if (key === "Escape") setLinkDraft(null);
              else if (key === "ArrowDown" || key === "ArrowUp") setLinkIndex((index) => (index + (key === "ArrowDown" ? 1 : -1) + offered.length) % offered.length);
              else takeOffer(offered[linkIndex]);
              return true;
            }}
            onOpenLink={(name) => {
              const target = allNotes.find(({ id, title: other }) => id !== note.id && other?.trim().toLowerCase() === name.toLowerCase())
                ?? linked.find((other) => noteDisplayTitle(other, 80).toLowerCase() === name.toLowerCase());
              if (target) onOpenNote(target);
            }}
          />
        </div>
        {!passageFirst && passages}
      </div>

      <div ref={footRef} className="open-note-foot">
        <div className="flex items-start">
          <div className="note-chips">
            <span className="mr-1.5 opacity-85">{place}</span>
            {note.tags.map((tag) => (
              <button key={tag} type="button" title={t("notes:editor.removeTag", { tag })} aria-label={t("notes:editor.removeTag", { tag })} onClick={() => setTags(note.tags.filter((other) => other !== tag))} className="note-chip group">
                #{tag}<X size={12} aria-hidden className="opacity-60 group-hover:opacity-100" />
              </button>
            ))}
            {linked.map((other) => (
              <span key={other.id} className="note-chip">
                <button type="button" onClick={() => onOpenNote(other)} className="flex min-w-0 items-center gap-1.5">
                  <Link2 size={14} aria-hidden className="shrink-0" /><span className="max-w-48 truncate">{noteDisplayTitle(other, 60) || t("notes:untitled")}</span>
                </button>
                <button type="button" title={t("notes:editor.unlink")} aria-label={t("notes:editor.unlink")} onClick={() => void actions.unlink(note.id, other.id).catch(failed)} className="opacity-60 hover:opacity-100"><X size={12} /></button>
              </span>
            ))}
            <TagInput onAdd={(tag) => setTags([...note.tags, tag])} />
            <Popover label={t("notes:wall.linkTo")} title={t("notes:wall.linkTo")} buttonClassName="note-add" className="w-80 rounded-lg" button={<><Plus size={13} aria-hidden />{t("notes:wall.addLink")}</>}>
              {(close) => <LinkPicker notes={linkable} onPick={(target) => { close(); void link(target); }} />}
            </Popover>
          </div>
          <PaperButton label={wide ? t("notes:wall.narrower") : t("notes:wall.wider")} onClick={() => onWide(!wide)}>{wide ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</PaperButton>
          <PaperButton label={eraseLabel} onClick={() => void erase()}><Trash2 size={17} /></PaperButton>
          <PaperButton label={`${t("notes:wall.close")} (Esc)`} onClick={onClose}><X size={19} /></PaperButton>
        </div>
        <div className="-ml-2.5 mt-1 flex flex-wrap items-center">
          <PaperButton keepsCaret label={`${t("notes:wall.bold")} (Ctrl+B)`} onClick={() => editorRef.current?.toggle("bold")}><Bold size={17} /></PaperButton>
          <PaperButton keepsCaret label={`${t("notes:wall.italic")} (Ctrl+I)`} onClick={() => editorRef.current?.toggle("italic")}><Italic size={17} /></PaperButton>
          <PaperButton keepsCaret label={t("notes:wall.list")} onClick={() => editorRef.current?.toggle("list")}><List size={18} /></PaperButton>
          <PaperButton keepsCaret label={t("notes:wall.quote")} pressed={picking} onClick={() => onPicking(!picking)}><Quote size={17} /></PaperButton>
          <span aria-hidden className="mx-1.5 h-5 w-px bg-[var(--paper-line)]" />
          <div role="group" aria-label={t("notes:color.label")} className="flex">
            {[...NOTE_COLORS, "none" as const].map((color) => (
              <button
                key={color}
                type="button"
                aria-pressed={note.color === color}
                title={t(`notes:color.${color}`)}
                aria-label={t(`notes:color.${color}`)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void send({ color }).catch(() => undefined)}
                className="note-dot"
                style={{ "--dot": `var(--paper-${color})` } as CSSProperties & Record<"--dot", string>}
              />
            ))}
          </div>
          <span className="flex-1" />
          {main && anchors.length === 1 && canRead(main.sourceKey) && (
            <button type="button" onClick={() => onRead(note, main)} className="note-read"><BookOpen size={17} aria-hidden />{t("notes:wall.read")}</button>
          )}
        </div>
      </div>

      {linkDraft && offered.length > 0 && createPortal(
        <div
          role="listbox"
          aria-label={t("notes:wall.linkTo")}
          data-lyceum-floating=""
          className="fixed z-[90] w-80 rounded-lg border border-border-strong bg-surface p-1.5 shadow-xl"
          style={{ left: Math.min(linkDraft.left, window.innerWidth - 332), top: Math.min(linkDraft.bottom + 6, window.innerHeight - 40 * offered.length - 24) }}
        >
          {offered.map((other, index) => <LinkOption key={other.id} note={other} active={index === linkIndex} onPick={() => takeOffer(other)} />)}
        </div>,
        document.body,
      )}
    </div>
  );
});

function PaperButton({ label, onClick, pressed, keepsCaret = false, children }: { label: string; onClick: () => void; pressed?: boolean; keepsCaret?: boolean; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={pressed} onMouseDown={keepsCaret ? (event) => event.preventDefault() : undefined} onClick={onClick} className="note-button">
      {children}
    </button>
  );
}

function TagInput({ onAdd }: { onAdd: (tag: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const add = () => {
    if (text.trim()) onAdd(text);
    setText("");
  };
  return (
    <input
      value={text}
      maxLength={48}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== ",") return;
        event.preventDefault();
        add();
      }}
      onBlur={add}
      placeholder={`+ ${t("notes:wall.addTag")}`}
      aria-label={t("notes:editor.tagPlaceholder")}
      className="note-tag-input"
    />
  );
}
