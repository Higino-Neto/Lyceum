import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  BookOpen,
  Globe,
  Loader2,
  NotebookPen,
} from "lucide-react";
import {
  anchorsForSource,
  filterNotes,
  groupByChapter,
  noteDisplayTitle,
  notesForSource,
  notesToMarkdown,
  sortNotes,
  sourceMarks,
  type MapMark,
  type Note,
  type NoteAnchor,
  type NoteColor,
  type NoteFilter,
  type NoteOrder,
  type NoteSourceSummary,
} from "../../../../core/notes";
import { useTabContext } from "../../../../contexts/TabContext";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import { translate, useTranslation } from "../../../../i18n";
import { splitPartner } from "../../../reader-tabs/model/tabsModel";
import { setActiveNote, setNotebookVisible, useNotebookSession } from "../../notebookSession";
import { sourceFromLocation } from "../../sources";
import { useNoteActions, useNotesSnapshot } from "../../useNotes";
import { useNotebookControls } from "../../useNotebookControls";
import { NoteCard } from "./NoteCard";
import { ALL_SCOPE, LOOSE_SCOPE, NotebookToolbar, type NotebookViewMode } from "./NotebookToolbar";
import { ResizableColumns } from "./ResizableColumns";
import { NoteEditor } from "./NoteEditor";
import { SourceMap } from "./SourceMap";
import { relativeTime } from "./format";

const NotesGraph = lazy(() => import("./NotesGraph"));

const ALL = ALL_SCOPE;
const LOOSE = LOOSE_SCOPE;
/** Below this width the list and the editor take turns instead of sharing the pane. */
const WIDE_LAYOUT = 600;

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * The Caderno: one tab with every note. Beside a reader it follows that
 * reader (its notes, in reading order, with a map of where they are);
 * alone it is the place to browse, search and connect all notes.
 */
export default function NotebookView({ tabId }: { tabId: string }) {
  const { t } = useTranslation();
  const { tabs, splits } = useTabContext();
  const { snapshot, isLoading } = useNotesSnapshot();
  const actions = useNoteActions();
  const session = useNotebookSession();
  const { revealAnchor } = useNotebookControls();
  const { ref: rootRef, width } = useElementWidth<HTMLDivElement>();
  const wide = width >= WIDE_LAYOUT;

  const partnerId = splitPartner(splits, tabId);
  const partner = tabs.find((tab) => tab.id === partnerId);
  const followed = partner ? sourceFromLocation(partner) : null;
  const [follow, setFollow] = useState(true);
  const [pinnedScope, setPinnedScope] = useLocalStorage<string>("notebook_scope", ALL);
  const [view, setView] = useLocalStorage<NotebookViewMode>("notebook_view", "notes");
  const [order, setOrder] = useLocalStorage<NoteOrder>("notebook_order", "text");
  const [query, setQuery] = useState("");
  const [colors, setColors] = useState<NoteColor[]>([]);
  const [kind, setKind] = useState<NoteFilter["kind"]>("all");
  const [selectedId, setSelectedId] = useState<string | null>(session.activeNoteId);
  const [editorFocus, setEditorFocus] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const following = Boolean(follow && followed);
  const scope = following ? followed!.key : pinnedScope;
  const sourcesByKey = useMemo(() => new Map(snapshot.sources.map((source) => [source.key, source])), [snapshot.sources]);
  const followedKey = followed?.key;
  const followedTitle = followed?.title;
  const followedKind = followed?.kind;
  const followedUrl = followed?.url ?? null;
  const scopeSource = useMemo<Pick<NoteSourceSummary, "key" | "title" | "kind" | "url"> | null>(() => {
    if (scope === ALL || scope === LOOSE) return null;
    const known = sourcesByKey.get(scope);
    if (known) return known;
    return following && followedKey && followedKind
      ? { key: followedKey, title: followedTitle ?? followedKey, kind: followedKind, url: followedUrl }
      : null;
  }, [followedKey, followedKind, followedTitle, followedUrl, following, scope, sourcesByKey]);

  useEffect(() => {
    setNotebookVisible(true);
    return () => setNotebookVisible(false);
  }, []);

  useEffect(() => {
    setActiveNote(selectedId);
  }, [selectedId]);

  // Following a different reader starts from its list again.
  useEffect(() => {
    setFollow(true);
  }, [followed?.key]);

  const scopeNotes = useMemo(() => {
    if (scope === ALL) return snapshot.notes;
    if (scope === LOOSE) return snapshot.notes.filter((note) => !note.sourceKey && note.anchors.length === 0);
    return notesForSource(snapshot.notes, scope);
  }, [scope, snapshot.notes]);

  const filter = useMemo<NoteFilter>(() => ({ query, colors, kind }), [colors, kind, query]);
  const visibleNotes = useMemo(() => {
    const scopeKey = scopeSource?.key ?? null;
    return sortNotes(filterNotes(scopeNotes, filter), scopeKey ? order : "recent", scopeKey);
  }, [filter, order, scopeNotes, scopeSource?.key]);

  const selected = selectedId ? snapshot.notes.find((note) => note.id === selectedId) ?? null : null;

  // Requests from readers ("open in Caderno").
  const handledFocus = useRef<number | null>(null);
  useEffect(() => {
    const request = session.focusRequest;
    if (!request || handledFocus.current === request.nonce) return;
    const note = snapshot.notes.find((candidate) => candidate.id === request.noteId);
    if (!note) return;
    handledFocus.current = request.nonce;
    if (!scopeNotes.some((candidate) => candidate.id === note.id)) {
      if (followed && notesForSource([note], followed.key).length > 0) setFollow(true);
      else {
        setFollow(false);
        setPinnedScope(note.sourceKey ?? ALL);
      }
    }
    setQuery("");
    setColors([]);
    setKind("all");
    setView("notes");
    setSelectedId(note.id);
    setEditorFocus(request.edit);
  }, [followed, scopeNotes, session.focusRequest, setPinnedScope, setView, snapshot.notes]);

  useEffect(() => {
    if (!selectedId) return;
    listRef.current?.querySelector(`[data-note-card="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, view]);

  const linkCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of snapshot.links) {
      counts.set(link.noteAId, (counts.get(link.noteAId) ?? 0) + 1);
      counts.set(link.noteBId, (counts.get(link.noteBId) ?? 0) + 1);
    }
    return counts;
  }, [snapshot.links]);

  const reveal = useCallback((note: Note, anchor: NoteAnchor) => {
    revealAnchor(anchor, sourcesByKey.get(anchor.sourceKey));
  }, [revealAnchor, sourcesByKey]);

  /**
   * Opens a note in the editor. The reader only moves when asked (Ctrl+click
   * or the passage chip): browsing notes must not lose the reading position.
   */
  const selectNote = useCallback((note: Note, options: { focusEditor?: boolean; reveal?: boolean } = {}) => {
    setSelectedId(note.id);
    setEditorFocus(Boolean(options.focusEditor));
    if (!options.reveal) return;
    const local = scopeSource ? anchorsForSource(note, scopeSource.key) : [];
    const anchor = (local.length > 0 ? local : note.anchors).slice().sort((a, b) => a.position - b.position)[0];
    if (anchor) revealAnchor(anchor, sourcesByKey.get(anchor.sourceKey));
  }, [revealAnchor, scopeSource, sourcesByKey]);

  const createNote = async () => {
    try {
      const source = scope !== ALL && scope !== LOOSE
        ? (following && followed ? followed : scopeSource ? { key: scopeSource.key, kind: scopeSource.kind, title: scopeSource.title, url: scopeSource.url } : null)
        : null;
      const note = await actions.create({ source, body: "" });
      setQuery("");
      setSelectedId(note.id);
      setEditorFocus(true);
    } catch {
      toast.error(t("notes:errors.save"));
    }
  };

  const exportNotes = async () => {
    const content = notesToMarkdown(scopeSource ? { key: scopeSource.key, title: scopeSource.title, url: scopeSource.url } : null, visibleNotes, {
      untitled: scope === ALL ? t("notes:notebook.allNotes") : t("notes:untitled"),
      page: (page) => translate("notes:anchor.page", { page }),
      passages: t("notes:editor.passagesTitle"),
      highlights: t("notes:export.highlights"),
    });
    try {
      const path = await actions.exportMarkdown(scopeSource?.title ?? t("notes:notebook.allNotes"), content);
      if (path) toast.success(t("notes:toasts.exported"));
    } catch {
      toast.error(t("notes:errors.export"));
    }
  };

  const moveSelection = (delta: number) => {
    if (visibleNotes.length === 0) return;
    const index = visibleNotes.findIndex((note) => note.id === selectedId);
    const next = visibleNotes[Math.max(0, Math.min(visibleNotes.length - 1, index + delta))] ?? visibleNotes[0];
    if (next) selectNote(next);
  };

  const marks = useMemo(() => (scopeSource ? sourceMarks(visibleNotes, scopeSource.key) : []), [scopeSource, visibleNotes]);
  const markTitles = useMemo(() => new Map(visibleNotes.map((note) => [note.id, noteDisplayTitle(note, 90) || t("notes:untitled")])), [t, visibleNotes]);
  const filtersActive = Boolean(query || colors.length || kind !== "all");
  const showEditorOnly = !wide && selected && view === "notes";
  const showOverview = view === "notes" && scope === ALL && !filtersActive;

  const pickMark = useCallback((mark: MapMark) => {
    const note = snapshot.notes.find((candidate) => candidate.id === mark.noteId);
    if (!note) return;
    setSelectedId(note.id);
    setEditorFocus(false);
    const anchor = note.anchors.find((candidate) => candidate.id === mark.anchorId);
    if (anchor) reveal(note, anchor);
  }, [reveal, snapshot.notes]);

  const editor = selected ? (
    <NoteEditor
      key={selected.id}
      note={selected}
      allNotes={snapshot.notes}
      links={snapshot.links}
      sources={sourcesByKey}
      autoFocus={editorFocus}
      onBack={wide ? undefined : () => setSelectedId(null)}
      onOpenNote={(note) => selectNote(note)}
      onReveal={reveal}
      onDeleted={() => setSelectedId(null)}
    />
  ) : null;

  const header = (
    <NotebookToolbar
      title={scope === ALL ? t("notes:notebook.allNotes") : scope === LOOSE ? t("notes:notebook.looseNotes") : scopeSource?.title ?? t("notes:notebook.title")}
      count={visibleNotes.length}
      following={following}
      followed={followed ? { key: followed.key, title: followed.title } : null}
      scope={scope}
      sources={snapshot.sources}
      onFollow={() => setFollow(true)}
      onPickScope={(key) => {
        setFollow(false);
        setPinnedScope(key);
        setSelectedId(null);
      }}
      query={query}
      onQuery={setQuery}
      searchRef={searchRef}
      onSearchKey={(event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          moveSelection(1);
        } else if (event.key === "Enter" && visibleNotes[0]) {
          selectNote(selected && visibleNotes.includes(selected) ? selected : visibleNotes[0], { focusEditor: true });
        }
      }}
      colors={colors}
      onColors={setColors}
      kind={kind}
      onKind={setKind}
      order={order}
      onOrder={setOrder}
      showOrder={Boolean(scopeSource) && view === "notes"}
      view={view}
      onView={setView}
      onExport={() => void exportNotes()}
      canExport={visibleNotes.length > 0}
      onNewNote={() => void createNote()}
    />
  );

  let content: React.ReactNode;
  if (isLoading) {
    content = (
      <div className="flex flex-1 items-center justify-center text-foreground-subtle">
        <Loader2 size={18} className="animate-spin" aria-label={t("common:status.loading")} />
      </div>
    );
  } else if (view === "graph") {
    content = (
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 size={18} className="animate-spin text-foreground-subtle" /></div>}>
            <NotesGraph
              notes={visibleNotes}
              allNotes={snapshot.notes}
              links={snapshot.links}
              sources={snapshot.sources}
              selectedId={selectedId}
              onSelect={(note) => {
                setSelectedId(note?.id ?? null);
                setEditorFocus(false);
              }}
              onLink={(a, b) => void actions.link(a, b).catch(() => toast.error(t("notes:errors.save")))}
            />
          </Suspense>
        </div>
        {selected && wide && <div className="w-[min(420px,45%)] flex-shrink-0 border-l border-border">{editor}</div>}
        {selected && !wide && (
          <div className="absolute inset-x-0 bottom-0 z-30 h-[55%] border-t border-border-strong bg-surface shadow-2xl">{editor}</div>
        )}
      </div>
    );
  } else if (showEditorOnly) {
    content = <div className="min-h-0 flex-1">{editor}</div>;
  } else if (showOverview) {
    const overview = (
        <div ref={listRef} className="h-full min-h-0 min-w-0 overflow-y-auto">
          <Overview
            sources={snapshot.sources}
            notes={snapshot.notes}
            onPickSource={(key) => {
              setFollow(false);
              setPinnedScope(key);
            }}
            onOpen={(note, reveal) => selectNote(note, { focusEditor: !reveal, reveal })}
            selectedId={selectedId}
            linkCounts={linkCounts}
            onReveal={reveal}
          />
        </div>
    );
    content = wide ? (
      <ResizableColumns
        fixed="right"
        storageKey="notebook_overview_editor_width"
        defaultWidth={460}
        minWidth={320}
        minOther={300}
        left={overview}
        right={editor ?? <EditorPlaceholder />}
      />
    ) : <div className="min-h-0 flex-1">{overview}</div>;
  } else {
    const list = (
      <div className="flex h-full min-h-0">
        {scopeSource && marks.length > 0 && (
          <div className="flex w-4 flex-shrink-0 flex-col items-center py-3">
            <SourceMap
              orientation="vertical"
              marks={marks}
              titles={markTitles}
              selectedNoteId={selectedId}
              onPick={pickMark}
              className="w-2"
              ariaLabel={t("notes:map.label")}
            />
          </div>
        )}
        <div
          ref={listRef}
          role="listbox"
          aria-label={t("notes:notebook.listLabel")}
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              moveSelection(event.key === "ArrowDown" ? 1 : -1);
            } else if (event.key === "Enter" && selected) {
              event.preventDefault();
              selectNote(selected, { focusEditor: true });
            } else if (event.key === "/" ) {
              event.preventDefault();
              searchRef.current?.focus();
            }
          }}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto py-2 pl-1 pr-2 focus:outline-none"
        >
          {visibleNotes.length === 0 ? (
            <EmptyList filtered={filtersActive} following={following} />
          ) : scopeSource && order === "text" ? (
            groupByChapter(visibleNotes, scopeSource.key).map((section) => (
              <section key={section.key} className="mb-2">
                {section.chapter && (
                  <h3 className="sticky top-0 z-10 -mx-2 mb-1 truncate bg-surface/95 px-4 py-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle backdrop-blur">
                    {section.chapter}
                  </h3>
                )}
                <div className="space-y-1">
                  {section.notes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      sourceKey={scopeSource.key}
                      selected={note.id === selectedId}
                      linkCount={linkCounts.get(note.id) ?? 0}
                      onSelect={(note, reveal) => selectNote(note, { reveal })}
                      onReveal={reveal}
                    />
                  ))}
                </div>
              </section>
            ))
          ) : (
            <div className="space-y-1">
              {visibleNotes.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  sourceKey={scopeSource?.key ?? null}
                  selected={note.id === selectedId}
                  sourceTitle={!scopeSource && note.sourceKey ? sourcesByKey.get(note.sourceKey)?.title : null}
                  linkCount={linkCounts.get(note.id) ?? 0}
                  onSelect={(note, reveal) => selectNote(note, { reveal })}
                  onReveal={reveal}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
    content = wide ? (
      <ResizableColumns
        fixed="left"
        storageKey="notebook_list_width"
        defaultWidth={340}
        minWidth={240}
        minOther={320}
        left={list}
        right={editor ?? <EditorPlaceholder />}
      />
    ) : <div className="min-h-0 flex-1">{list}</div>;
  }

  return (
    <div ref={rootRef} className="relative flex h-full min-h-0 flex-col bg-surface" data-notebook>
      {header}
      {content}
    </div>
  );
}

function EditorPlaceholder() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center text-foreground-subtle">
      <NotebookPen size={20} />
      <p className="text-sm">{t("notes:notebook.pickNote")}</p>
    </div>
  );
}

function EmptyList({ filtered, following }: { filtered: boolean; following: boolean }) {
  const { t } = useTranslation();
  if (filtered) return <p className="px-4 py-10 text-center text-sm text-foreground-subtle">{t("notes:notebook.noMatches")}</p>;
  return (
    <div className="mx-auto max-w-sm px-4 py-10 text-center">
      <NotebookPen size={22} className="mx-auto text-foreground-subtle" />
      <p className="mt-3 text-sm font-medium text-foreground">{t("notes:notebook.emptyTitle")}</p>
      <p className="mt-1 text-xs leading-relaxed text-foreground-muted">{following ? t("notes:notebook.emptyFollowing") : t("notes:notebook.emptyBody")}</p>
      <dl className="mt-4 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-left text-xs text-foreground-muted">
        <dt><kbd className="rounded-sm border border-border px-1">H</kbd></dt><dd>{t("notes:notebook.keyHighlight")}</dd>
        <dt><kbd className="rounded-sm border border-border px-1">N</kbd></dt><dd>{t("notes:notebook.keyNote")}</dd>
        <dt><kbd className="rounded-sm border border-border px-1">A</kbd></dt><dd>{t("notes:notebook.keyAttach")}</dd>
        <dt><kbd className="rounded-sm border border-border px-1">Ctrl+Shift+N</kbd></dt><dd>{t("notes:notebook.keyToggle")}</dd>
      </dl>
    </div>
  );
}

function Overview({
  sources, notes, selectedId, linkCounts, onPickSource, onOpen, onReveal,
}: {
  sources: NoteSourceSummary[];
  notes: Note[];
  selectedId: string | null;
  linkCounts: Map<string, number>;
  onPickSource: (key: string) => void;
  onOpen: (note: Note, reveal: boolean) => void;
  onReveal: (note: Note, anchor: NoteAnchor) => void;
}) {
  const { t, i18n } = useTranslation();
  const recent = useMemo(() => sortNotes(notes, "recent").slice(0, 6), [notes]);
  const sourceTitles = useMemo(() => new Map(sources.map((source) => [source.key, source.title])), [sources]);

  if (notes.length === 0) return <EmptyList filtered={false} following={false} />;

  return (
    <div className="space-y-6 px-3 py-3">
      <section>
        <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t("notes:notebook.sources")}</h3>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
          {sources.map((source) => {
            const sourceNotes = notesForSource(notes, source.key);
            const marks = sourceMarks(sourceNotes, source.key);
            const Icon = source.kind === "web" ? Globe : BookOpen;
            return (
              <button
                key={source.key}
                type="button"
                onClick={() => onPickSource(source.key)}
                className="group flex flex-col gap-2 rounded-md border border-border bg-surface p-3 text-left transition-colors hover:border-primary-border hover:bg-surface-muted/50"
              >
                <span className="flex min-w-0 items-start gap-2">
                  <Icon size={14} className="mt-0.5 flex-shrink-0 text-foreground-subtle" />
                  <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium leading-snug text-foreground">{source.title}</span>
                </span>
                <span className="h-3 w-full">
                  <SourceMap orientation="horizontal" marks={marks} ariaLabel={t("notes:map.label")} />
                </span>
                <span className="flex items-center gap-2 text-[11px] text-foreground-subtle">
                  {t("notes:notebook.count", { count: source.noteCount })}
                  {source.lastNoteAt && <span className="ml-auto">{relativeTime(source.lastNoteAt, i18n.language)}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <section>
        <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t("notes:notebook.recent")}</h3>
        <div className="space-y-1">
          {recent.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              sourceKey={note.sourceKey}
              selected={note.id === selectedId}
              sourceTitle={note.sourceKey ? sourceTitles.get(note.sourceKey) : null}
              linkCount={linkCounts.get(note.id) ?? 0}
              onSelect={onOpen}
              onReveal={onReveal}
            />
          ))}
        </div>
      </section>
      <p className="px-1 text-[11px] text-foreground-subtle">
        {t("notes:notebook.totals", { notes: notes.length, links: [...linkCounts.values()].reduce((sum, value) => sum + value, 0) / 2 })}
      </p>
    </div>
  );
}
