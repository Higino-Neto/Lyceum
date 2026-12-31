import { InfoHint, Tip } from "../../../../components/ui/Tip";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronRight, Link2, MapPin, Plus, Search, SearchX, Trash2, X } from "lucide-react";
import { useAnchoredPlacement } from "../floatingPosition";
import type { DraftField } from "./QuickDraft";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import {
  filterNotes,
  linkedNoteIds,
  noteDisplayTitle,
  normalizeTags,
  withQuotesKept,
  withQuotesShown,
  type Note,
  type NoteAnchor,
  type NoteColor,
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
  /** Put the caret in the note on open: true/"body" in the text, "title" in the title. */
  autoFocus: boolean | DraftField;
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
  const [body, setBody] = useState(() => withQuotesShown(note.body, note.citations));
  const [tagDraft, setTagDraft] = useState("");
  const [linkSearch, setLinkSearch] = useState<string | null>(null);
  const [suggest, setSuggest] = useState<{ start: number; query: string; index: number } | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const linkButtonRef = useRef<HTMLButtonElement | null>(null);
  const saved = useRef({ title: note.title ?? "", body: note.body });
  const timer = useRef<number | null>(null);
  const latest = useRef({ title, body });
  const citations = useRef(note.citations);
  citations.current = note.citations;
  latest.current = { title, body };

  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const nextTitle = latest.current.title;
    const nextBody = withQuotesKept(latest.current.body, citations.current);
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
      setBody(withQuotesShown(note.body, note.citations));
    }
    if ((note.title ?? "") !== saved.current.title) {
      saved.current.title = note.title ?? "";
      setTitle(note.title ?? "");
    }
  }, [note.body, note.citations, note.title]);

  useEffect(() => {
    if (!autoFocus) return;
    const element = autoFocus === "title" ? titleRef.current : bodyRef.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [autoFocus, note.id]);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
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

  const createdLabel = new Date(note.createdAt).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  return (
    <article className="flex h-full min-h-0 flex-col bg-surface" aria-label={noteDisplayTitle(note) || t("notes:untitled")}>
      <div className="flex h-10 flex-shrink-0 items-center gap-1 px-2">
        {onBack && (
          <button
            type="button"
            onClick={() => {
              flush();
              onBack();
            }}
            title={t("notes:editor.back")}
            aria-label={t("notes:editor.back")}
            className="flex h-8 w-8 items-center justify-center rounded-md text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
          >
            <ArrowLeft size={16} />
          </button>
        )}
        <ColorPicker
          value={note.color}
          onChange={(color) => void actions.update(note.id, { color }).catch(() => toast.error(t("notes:errors.save")))}
        />
        <span className="ml-auto truncate text-[11px] text-foreground-subtle" title={t("notes:editor.created", { when: createdLabel })}>
          {t("notes:editor.edited", { when: relativeTime(note.updatedAt, i18n.language) })}
        </span>
        <button
          type="button"
          onClick={() => void remove()}
          title={t("notes:actions.delete")}
          aria-label={t("notes:actions.delete")}
          className="flex h-8 w-8 items-center justify-center rounded-md text-foreground-subtle hover:bg-destructive-muted hover:text-destructive"
        >
          <Trash2 size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full max-w-[680px] flex-col px-6 pb-10 pt-4 sm:px-10">
          <input
            ref={titleRef}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              schedule();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || (event.key === "ArrowDown" && !suggest)) {
                event.preventDefault();
                bodyRef.current?.focus();
              }
            }}
            placeholder={t("notes:editor.titlePlaceholder")}
            aria-label={t("notes:editor.titleLabel")}
            className="w-full bg-transparent text-[26px] font-semibold leading-tight tracking-tight text-foreground outline-none placeholder:text-foreground-subtle/60"
          />

          <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-subtle">
            {note.tags.map((tag) => (
              <span key={tag} className="group/tag flex items-center gap-0.5 text-foreground-muted">
                #{tag}
                <button
                  type="button"
                  aria-label={t("notes:editor.removeTag", { tag })}
                  onClick={() => void actions.update(note.id, { tags: note.tags.filter((item) => item !== tag) })}
                  className="opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover/tag:opacity-100"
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
              placeholder={note.tags.length ? "+" : t("notes:editor.tagPlaceholder")}
              aria-label={t("notes:editor.tagPlaceholder")}
              className="h-6 w-28 min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-foreground-subtle/70 focus:w-40"
            />
          </div>

          {/* The writing area: deliberately large and empty, it is where the note lives. */}
          <div
            className="relative mt-5 flex-1 cursor-text"
            onMouseDown={(event) => {
              if (event.target !== event.currentTarget) return;
              event.preventDefault();
              const element = bodyRef.current;
              if (!element) return;
              element.focus();
              element.setSelectionRange(element.value.length, element.value.length);
            }}
          >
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
                // Up from the first line goes back to the title, like one document.
                if (event.key === "ArrowUp" && !(suggest && suggestions.length > 0)) {
                  const element = event.currentTarget;
                  if (!element.value.slice(0, element.selectionStart).includes("\n")) {
                    event.preventDefault();
                    titleRef.current?.focus();
                  }
                  return;
                }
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
              aria-label={t("notes:editor.bodyLabel")}
              spellCheck
              className="block min-h-[40vh] w-full resize-none bg-transparent text-base leading-7 text-foreground outline-none placeholder:text-foreground-subtle/70"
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

          <div className="mt-10 space-y-1 border-t border-border/60 pt-3">
            <Collapsible
              storageKey="notebook_section_passages"
              icon={<MapPin size={12} />}
              label={t("notes:editor.passagesTitle")}
              count={note.anchors.length}
              info={note.anchors.length === 0 ? t("notes:editor.noPassages") : t("notes:editor.attachHint")}
            >
              {note.anchors.length === 0 ? null : (
                <div className="space-y-3 pb-1">
                  {anchorsBySource.map(([sourceKey, anchors]) => (
                    <div key={sourceKey}>
                      {(anchorsBySource.length > 1 || sourceKey !== note.sourceKey) && (
                        <p className="mb-1 truncate text-[11px] font-medium text-foreground-subtle">{sources.get(sourceKey)?.title ?? sourceKey}</p>
                      )}
                      <ul className="space-y-0.5">
                        {anchors.map((anchor) => (
                          <li key={anchor.id} className="group relative">
                            <button
                              type="button"
                              onClick={() => onReveal(note, anchor)}
                              title={t("notes:card.reveal")}
                              className="w-full rounded-md py-1.5 pl-3 pr-8 text-left transition-colors hover:bg-surface-muted/60"
                            >
                              <span className="absolute bottom-2 left-0 top-2 w-0.5 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[note.color] }} />
                              {anchor.excerpt && <span className="line-clamp-3 block text-[13px] italic leading-relaxed text-foreground-muted">{anchor.excerpt}</span>}
                              <span className="mt-0.5 block text-[11px] text-foreground-subtle">{anchorLabel(anchor)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeAnchor(anchor)}
                              title={t("notes:editor.removePassage")}
                              aria-label={t("notes:editor.removePassage")}
                              className="absolute right-1 top-1.5 flex h-6 w-6 items-center justify-center rounded-sm text-foreground-subtle opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                            >
                              <X size={13} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </Collapsible>

            <Collapsible
              storageKey="notebook_section_links"
              icon={<Link2 size={12} />}
              label={t("notes:editor.linksTitle")}
              count={linked.length}
              info={t("notes:editor.linkHint")}
              action={(
                <Tip content={t("notes:editor.addLink")}>
                  <button
                    ref={linkButtonRef}
                    type="button"
                    aria-label={t("notes:editor.addLink")}
                    aria-expanded={linkSearch !== null}
                    onClick={() => setLinkSearch(linkSearch === null ? "" : null)}
                    className={`grid h-7 w-7 place-items-center rounded-md transition-colors hover:bg-surface-muted hover:text-foreground ${linkSearch !== null ? "bg-surface-muted text-foreground" : "text-foreground-subtle"}`}
                  >
                    <Plus size={14} />
                  </button>
                </Tip>
              )}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-1">
                {linked.map((item) => (
                  <span key={item.id} className="group/link flex max-w-full items-center gap-1.5 text-xs">
                    <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[item.color] }} />
                    <button type="button" onClick={() => onOpenNote(item)} className="truncate text-foreground-muted underline-offset-2 hover:text-foreground hover:underline">
                      {noteDisplayTitle(item, 50) || t("notes:untitled")}
                    </button>
                    <button
                      type="button"
                      aria-label={t("notes:editor.unlink")}
                      title={t("notes:editor.unlink")}
                      onClick={() => void actions.unlink(note.id, item.id)}
                      className="text-foreground-subtle opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover/link:opacity-100"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
              {linkSearch !== null && linkButtonRef.current && (
                <LinkPicker
                  anchor={linkButtonRef.current}
                  query={linkSearch}
                  candidates={linkCandidates}
                  onQuery={setLinkSearch}
                  onPick={(candidate) => {
                    void actions.link(note.id, candidate.id);
                    setLinkSearch(null);
                  }}
                  onClose={() => setLinkSearch(null)}
                />
              )}
            </Collapsible>
          </div>

          <p className="mt-6 text-[11px] text-foreground-subtle/80">
            {t("notes:editor.created", { when: createdLabel })}
          </p>
        </div>
      </div>
    </article>
  );
}

/** A quiet, collapsible section under the writing area (open state remembered). */
function Collapsible({ storageKey, icon, label, count, info, action, children }: {
  storageKey: string;
  icon: ReactNode;
  label: string;
  count: number;
  /** How the section works, in an ⓘ tip instead of a sentence. */
  info?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useLocalStorage<boolean>(storageKey, true);
  return (
    <section>
      <div className="flex h-8 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-8 items-center gap-1.5 rounded-md px-1 text-left text-xs text-foreground-subtle transition-colors hover:text-foreground-muted"
        >
          <ChevronRight size={13} className={`transition-transform ${open ? "rotate-90" : ""}`} />
          {icon}
          <span className="font-medium">{label}</span>
          {count > 0 && <span className="tabular-nums">{count}</span>}
        </button>
        {info && <InfoHint text={info} />}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {open && <div className="pl-5">{children}</div>}
    </section>
  );
}

/**
 * Choosing a note to link: a small card that opens next to the + button, on
 * whichever side has room (it sits at the bottom of the page), search first.
 */
function LinkPicker({ anchor, query, candidates, onQuery, onPick, onClose }: {
  anchor: HTMLElement;
  query: string;
  candidates: Note[];
  onQuery: (query: string) => void;
  onPick: (note: Note) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(0);
  const rect = useMemo(() => {
    const box = anchor.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }, [anchor]);
  const style = useAnchoredPlacement(ref, rect);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (ref.current?.contains(event.target as Node) || anchor.contains(event.target as Node)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={t("notes:editor.addLink")}
      data-lyceum-floating=""
      className="fixed z-[70] flex w-72 flex-col overflow-hidden rounded-lg border border-border-strong bg-overlay shadow-2xl"
      style={{ ...style, left: typeof style.left === "number" ? Math.max(8, Math.min(style.left, window.innerWidth - 296)) : style.left }}
    >
      <label className="flex h-10 flex-shrink-0 items-center gap-2 border-b border-border px-3">
        <Search size={14} className="text-foreground-subtle" />
        <input
          autoFocus
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onClose();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const delta = event.key === "ArrowDown" ? 1 : -1;
              if (candidates.length) setIndex((index + delta + candidates.length) % candidates.length);
            } else if (event.key === "Enter" && candidates[index]) {
              event.preventDefault();
              onPick(candidates[index]);
            }
          }}
          placeholder={t("notes:editor.linkSearch")}
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-input-placeholder"
        />
      </label>
      <ul className="min-h-0 overflow-y-auto py-1" role="listbox">
        {candidates.map((candidate, position) => (
          <li key={candidate.id}>
            <button
              type="button"
              role="option"
              aria-selected={position === index}
              onMouseEnter={() => setIndex(position)}
              onClick={() => onPick(candidate)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${position === index ? "bg-surface-muted text-foreground" : "text-foreground-muted"}`}
            >
              <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[candidate.color] }} />
              <span className="truncate">{noteDisplayTitle(candidate, 60) || t("notes:untitled")}</span>
            </button>
          </li>
        ))}
        {candidates.length === 0 && (
          <li className="grid place-items-center py-4 text-foreground-subtle" aria-label={t("notes:notebook.noMatches")}>
            <SearchX size={16} />
          </li>
        )}
      </ul>
    </div>,
    document.body,
  );
}

/** One dot showing the note's colour; the palette opens only when asked. */
function ColorPicker({ value, onChange }: { value: NoteColor; onChange: (color: NoteColor) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={t("notes:color.label")}
        aria-label={t("notes:color.label")}
        className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-muted"
      >
        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[value] }} />
      </button>
      {open && (
        <NoteColorDots
          size="sm"
          value={value}
          onChange={(color) => {
            onChange(color);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
