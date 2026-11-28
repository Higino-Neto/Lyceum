import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ArrowLeft, Link2, MapPin, Plus, Trash2, X } from "lucide-react";
import {
  filterNotes,
  linkedNoteIds,
  noteDisplayTitle,
  normalizeTags,
  type Note,
  type NoteAnchor,
  type NoteLink,
  type NoteSourceSummary,
} from "../../../../core/notes";
import { useTranslation } from "../../../../i18n";
import { NOTE_SWATCHES } from "../../noteColors";
import { useNoteActions } from "../../useNotes";
import { NoteColorDots } from "../NoteColorDots";
import { toastWithUndo } from "../undoToast";
import { anchorLabel, relativeTime } from "./format";

interface NoteEditorProps {
  note: Note;
  allNotes: Note[];
  links: NoteLink[];
  sources: Map<string, NoteSourceSummary>;
  autoFocus: boolean;
  onBack?: () => void;
  onOpenNote: (note: Note) => void;
  onReveal: (note: Note, anchor: NoteAnchor) => void;
  onDeleted: () => void;
}

const SAVE_DELAY_MS = 500;

/** `[[query` right before the caret, if the user is typing a link. */
function pendingLinkQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf("[[");
  if (open === -1) return null;
  const query = before.slice(open + 2);
  if (query.includes("]]") || query.includes("\n") || query.length > 80) return null;
  return { start: open, query };
}

/**
 * Writing a note: everything saves by itself. Passages show where the idea
 * came from and jump back to the reader; links connect ideas across books.
 */
export function NoteEditor({ note, allNotes, links, sources, autoFocus, onBack, onOpenNote, onReveal, onDeleted }: NoteEditorProps) {
  const { t, i18n } = useTranslation();
  const actions = useNoteActions();
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.body);
  const [tagDraft, setTagDraft] = useState("");
  const [linkSearch, setLinkSearch] = useState<string | null>(null);
  const [suggest, setSuggest] = useState<{ start: number; query: string; index: number } | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const saved = useRef({ title: note.title ?? "", body: note.body });
  const timer = useRef<number | null>(null);
  const latest = useRef({ title, body });
  latest.current = { title, body };

  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const { title: nextTitle, body: nextBody } = latest.current;
    if (nextTitle === saved.current.title && nextBody === saved.current.body) return;
    saved.current = { title: nextTitle, body: nextBody };
    void actions.update(note.id, { title: nextTitle, body: nextBody }).catch(() => toast.error(t("notes:errors.save")));
  }, [actions, note.id, t]);

  const schedule = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  // Saves on switching notes, closing the Caderno or leaving the app.
  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [flush]);

  // Changes from elsewhere (the quick card in the reader) when not typing here.
  useEffect(() => {
    if (timer.current) return;
    if (note.body !== saved.current.body) {
      saved.current.body = note.body;
      setBody(note.body);
    }
    if ((note.title ?? "") !== saved.current.title) {
      saved.current.title = note.title ?? "";
      setTitle(note.title ?? "");
    }
  }, [note.body, note.title]);

  useEffect(() => {
    if (!autoFocus) return;
    const element = bodyRef.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [autoFocus, note.id]);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(140, element.scrollHeight)}px`;
  }, [body]);

  const linked = useMemo(() => {
    const ids = new Set(linkedNoteIds(links, note.id));
    return allNotes.filter((candidate) => ids.has(candidate.id));
  }, [allNotes, links, note.id]);

  const suggestions = useMemo(() => {
    if (!suggest) return [];
    return filterNotes(allNotes.filter((candidate) => candidate.id !== note.id), { query: suggest.query, kind: "written" }).slice(0, 6);
  }, [allNotes, note.id, suggest]);

  const linkCandidates = useMemo(() => {
    if (linkSearch === null) return [];
    const taken = new Set([note.id, ...linked.map((item) => item.id)]);
    return filterNotes(allNotes.filter((candidate) => !taken.has(candidate.id)), { query: linkSearch }).slice(0, 8);
  }, [allNotes, linkSearch, linked, note.id]);

  const insertLink = (target: Note) => {
    if (!suggest) return;
    const name = noteDisplayTitle(target, 80);
    const caret = bodyRef.current?.selectionStart ?? body.length;
    const next = `${body.slice(0, suggest.start)}[[${name}]]${body.slice(caret)}`;
    setBody(next);
    setSuggest(null);
    schedule();
    void actions.link(note.id, target.id).catch(() => undefined);
    window.requestAnimationFrame(() => {
      const position = suggest.start + name.length + 4;
      bodyRef.current?.focus();
      bodyRef.current?.setSelectionRange(position, position);
    });
  };

  const addTags = (raw: string) => {
    const next = normalizeTags([...note.tags, ...raw.split(/[,\s]+/)]);
    setTagDraft("");
    if (next.join() !== note.tags.join()) void actions.update(note.id, { tags: next }).catch(() => toast.error(t("notes:errors.save")));
  };

  const removeAnchor = async (anchor: NoteAnchor) => {
    try {
      await actions.removeAnchor(anchor.id);
      toastWithUndo(t("notes:toasts.passageRemoved"), () => {
        void actions.addAnchor(note.id, {
          sourceKey: anchor.sourceKey,
          locator: anchor.locator,
          excerpt: anchor.excerpt,
          position: anchor.position,
          page: anchor.page,
          chapter: anchor.chapter,
        });
      });
    } catch {
      toast.error(t("notes:errors.save"));
    }
  };

  const remove = async () => {
    flush();
    try {
      await actions.remove(note.id);
      onDeleted();
      toastWithUndo(t("notes:toasts.deleted"), () => void actions.restore(note.id));
    } catch {
      toast.error(t("notes:errors.delete"));
    }
  };

  const anchorsBySource = useMemo(() => {
    const groups = new Map<string, NoteAnchor[]>();
    for (const anchor of [...note.anchors].sort((a, b) => a.position - b.position)) {
      groups.set(anchor.sourceKey, [...(groups.get(anchor.sourceKey) ?? []), anchor]);
    }
    return [...groups.entries()];
  }, [note.anchors]);

  return (
    <article className="flex h-full min-h-0 flex-col bg-surface" aria-label={noteDisplayTitle(note) || t("notes:untitled")}>
      <div className="h-1 flex-shrink-0" style={{ backgroundColor: NOTE_SWATCHES[note.color] }} />
      <div className="flex flex-shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        {onBack && (
          <button
            type="button"
            onClick={() => {
              flush();
              onBack();
            }}
            title={t("notes:editor.back")}
            aria-label={t("notes:editor.back")}
            className="flex h-8 w-8 items-center justify-center rounded-md text-foreground-muted hover:bg-surface-muted hover:text-foreground"
          >
            <ArrowLeft size={16} />
          </button>
        )}
        <NoteColorDots
          size="sm"
          value={note.color}
          onChange={(color) => void actions.update(note.id, { color }).catch(() => toast.error(t("notes:errors.save")))}
        />
        <span className="ml-auto text-[11px] text-foreground-subtle">
          {t("notes:editor.edited", { when: relativeTime(note.updatedAt, i18n.language) })}
        </span>
        <button
          type="button"
          onClick={() => void remove()}
          title={t("notes:actions.delete")}
          aria-label={t("notes:actions.delete")}
          className="flex h-8 w-8 items-center justify-center rounded-md text-foreground-muted hover:bg-destructive-muted hover:text-destructive"
        >
          <Trash2 size={15} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[720px] px-5 pb-10 pt-4">
          <input
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              schedule();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                bodyRef.current?.focus();
              }
            }}
            placeholder={t("notes:editor.titlePlaceholder")}
            className="w-full bg-transparent text-xl font-semibold leading-tight text-foreground outline-none placeholder:text-foreground-subtle"
          />

          <div className="relative mt-3">
            <textarea
              ref={bodyRef}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                schedule();
                const query = pendingLinkQuery(event.target.value, event.target.selectionStart);
                setSuggest(query ? { ...query, index: 0 } : null);
              }}
              onKeyDown={(event) => {
                if (!suggest || suggestions.length === 0) return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const delta = event.key === "ArrowDown" ? 1 : -1;
                  setSuggest({ ...suggest, index: (suggest.index + delta + suggestions.length) % suggestions.length });
                } else if (event.key === "Enter" || event.key === "Tab") {
                  event.preventDefault();
                  const target = suggestions[suggest.index] ?? suggestions[0];
                  if (target) insertLink(target);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setSuggest(null);
                }
              }}
              onBlur={() => {
                window.setTimeout(() => setSuggest(null), 150);
                flush();
              }}
              placeholder={t("notes:editor.bodyPlaceholder")}
              className="block w-full resize-none bg-transparent text-[15px] leading-relaxed text-foreground outline-none placeholder:text-foreground-subtle"
            />
            {suggest && suggestions.length > 0 && (
              <ul className="absolute left-0 z-20 mt-1 w-72 overflow-hidden rounded-md border border-border-strong bg-overlay py-1 shadow-xl" role="listbox">
                {suggestions.map((candidate, index) => (
                  <li key={candidate.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={index === suggest.index}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        insertLink(candidate);
                      }}
                      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${index === suggest.index ? "bg-primary-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted"}`}
                    >
                      <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[candidate.color] }} />
                      <span className="truncate">{noteDisplayTitle(candidate, 60)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            {note.tags.map((tag) => (
              <span key={tag} className="flex items-center gap-1 rounded-sm bg-primary-muted px-1.5 py-0.5 text-xs text-primary">
                #{tag}
                <button
                  type="button"
                  aria-label={t("notes:editor.removeTag", { tag })}
                  onClick={() => void actions.update(note.id, { tags: note.tags.filter((item) => item !== tag) })}
                  className="opacity-60 hover:opacity-100"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <input
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => {
                if ((event.key === "Enter" || event.key === ",") && tagDraft.trim()) {
                  event.preventDefault();
                  addTags(tagDraft);
                } else if (event.key === "Backspace" && !tagDraft && note.tags.length > 0) {
                  void actions.update(note.id, { tags: note.tags.slice(0, -1) });
                }
              }}
              onBlur={() => tagDraft.trim() && addTags(tagDraft)}
              placeholder={t("notes:editor.tagPlaceholder")}
              className="h-6 min-w-[80px] flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-foreground-subtle"
            />
          </div>

          <section className="mt-7">
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">
              <MapPin size={12} />
              {t("notes:editor.passages", { count: note.anchors.length })}
            </h3>
            {note.anchors.length === 0 && (
              <p className="rounded-md border border-dashed border-border px-3 py-3 text-xs leading-relaxed text-foreground-subtle">{t("notes:editor.noPassages")}</p>
            )}
            <div className="space-y-3">
              {anchorsBySource.map(([sourceKey, anchors]) => (
                <div key={sourceKey}>
                  {(anchorsBySource.length > 1 || sourceKey !== note.sourceKey) && (
                    <p className="mb-1 truncate text-xs font-medium text-foreground-muted">{sources.get(sourceKey)?.title ?? sourceKey}</p>
                  )}
                  <ul className="space-y-1.5">
                    {anchors.map((anchor) => (
                      <li key={anchor.id} className="group relative">
                        <button
                          type="button"
                          onClick={() => onReveal(note, anchor)}
                          title={t("notes:card.reveal")}
                          className="w-full rounded-md border border-border bg-surface-muted/40 py-2 pl-3 pr-8 text-left transition-colors hover:border-primary-border hover:bg-primary-muted/40"
                          style={{ borderLeft: `3px solid ${NOTE_SWATCHES[note.color]}` }}
                        >
                          {anchor.excerpt && <span className="line-clamp-4 block text-[13px] italic leading-relaxed text-foreground">“{anchor.excerpt}”</span>}
                          <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-foreground-subtle">
                            <MapPin size={11} />
                            {anchorLabel(anchor)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeAnchor(anchor)}
                          title={t("notes:editor.removePassage")}
                          aria-label={t("notes:editor.removePassage")}
                          className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-sm text-foreground-subtle opacity-0 transition-opacity hover:bg-surface hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <X size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {note.anchors.length > 0 && <p className="mt-2 text-[11px] text-foreground-subtle">{t("notes:editor.attachHint")}</p>}
          </section>

          <section className="mt-7">
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">
              <Link2 size={12} />
              {t("notes:editor.links", { count: linked.length })}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {linked.map((item) => (
                <span key={item.id} className="group flex max-w-full items-center gap-1 rounded-md border border-border bg-surface-muted/40 pl-2 text-xs">
                  <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[item.color] }} />
                  <button type="button" onClick={() => onOpenNote(item)} className="truncate py-1 text-foreground hover:text-primary">
                    {noteDisplayTitle(item, 50) || t("notes:untitled")}
                  </button>
                  <button
                    type="button"
                    aria-label={t("notes:editor.unlink")}
                    title={t("notes:editor.unlink")}
                    onClick={() => void actions.unlink(note.id, item.id)}
                    className="px-1.5 py-1 text-foreground-subtle hover:text-destructive"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              {linkSearch === null ? (
                <button
                  type="button"
                  onClick={() => setLinkSearch("")}
                  className="flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-1 text-xs text-foreground-muted hover:border-primary-border hover:text-primary"
                >
                  <Plus size={12} />
                  {t("notes:editor.addLink")}
                </button>
              ) : (
                <div className="relative w-64">
                  <input
                    autoFocus
                    value={linkSearch}
                    onChange={(event) => setLinkSearch(event.target.value)}
                    onBlur={() => window.setTimeout(() => setLinkSearch(null), 150)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        setLinkSearch(null);
                      } else if (event.key === "Enter" && linkCandidates[0]) {
                        void actions.link(note.id, linkCandidates[0].id);
                        setLinkSearch(null);
                      }
                    }}
                    placeholder={t("notes:editor.linkSearch")}
                    className="h-7 w-full rounded-md border border-input-border bg-input px-2 text-xs text-foreground outline-none placeholder:text-input-placeholder focus:border-primary-border"
                  />
                  {linkCandidates.length > 0 && (
                    <ul className="absolute left-0 z-20 mt-1 w-full overflow-hidden rounded-md border border-border-strong bg-overlay py-1 shadow-xl">
                      {linkCandidates.map((candidate) => (
                        <li key={candidate.id}>
                          <button
                            type="button"
                            onMouseDown={(event) => {
                              event.preventDefault();
                              void actions.link(note.id, candidate.id);
                              setLinkSearch(null);
                            }}
                            className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                          >
                            <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[candidate.color] }} />
                            <span className="truncate">{noteDisplayTitle(candidate, 60) || t("notes:untitled")}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </section>

          <p className="mt-8 text-[11px] text-foreground-subtle">
            {t("notes:editor.created", { when: new Date(note.createdAt).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" }) })}
          </p>
        </div>
      </div>
    </article>
  );
}
