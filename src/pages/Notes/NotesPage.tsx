import { Segments } from "../../components/ui/Segments";
import WelcomePanel, { WelcomeAction } from "../../components/ui/WelcomePanel";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { ArrowLeft, BookOpen, Check, ChevronDown, Globe, Highlighter, Loader2, NotebookPen, Plus, Search, SlidersHorizontal, Tablet, TextSelect, X } from "lucide-react";
import {
  NOTE_COLORS,
  anchorsForSource,
  filterNotes,
  groupByChapter,
  notesForSource,
  sortNotes,
  tagCounts,
  type Note,
  type NoteAnchor,
  type NoteColor,
  type NoteFilter,
  type NoteSourceSummary,
} from "../../core/notes";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useTranslation } from "../../i18n";
import { fetchAllLibraryBooks } from "../../components/library/fetchAllLibraryBooks";
import { useThumbnails } from "../DashboardPage/hooks/useDashboardData";
import { NOTE_SWATCHES } from "../../features/notes/noteColors";
import { notesAvailable, useNoteActions, useNotesSnapshot } from "../../features/notes/useNotes";
import { requestNoteFocus, requestReveal } from "../../features/notes/notebookSession";
import { resolveLibraryBook } from "../../features/library/openLibraryBook";
import { navigateToReader } from "../../features/reader-tabs/readerLaunch";
import { NoteCard } from "../../features/notes/ui/notebook/NoteCard";
import { NoteEditor } from "../../features/notes/ui/notebook/NoteEditor";
import { QuickDraft, type DraftField } from "../../features/notes/ui/notebook/QuickDraft";
import { ResizableColumns } from "../../features/notes/ui/notebook/ResizableColumns";
import { relativeTime } from "../../features/notes/ui/notebook/format";
import { useKindleMarks, type BookWord } from "../../features/kindle/useKindleMarks";
import BookWords from "./BookWords";
import type { BookWithThumbnail } from "../../types/LibraryTypes";

const NotesGraph = lazy(() => import("../../features/notes/ui/notebook/NotesGraph"));

type NotesView = "books" | "all" | "words" | "graph";
const LOOSE = "loose";

/**
 * The Notes page: every note, organised so it is easy to find again.
 * Home is a shelf of the books (and pages) you annotated; opening one shows
 * its notes in reading order beside the editor. Search is always at the top
 * and looks through every note, passage and tag.
 */
export default function NotesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { snapshot, isLoading } = useNotesSnapshot();
  const actions = useNoteActions();
  const [view, setView] = useLocalStorage<NotesView>("notes_page_view", "books");
  const [query, setQuery] = useState("");
  const [colors, setColors] = useState<NoteColor[]>([]);
  const [kind, setKind] = useState<NonNullable<NoteFilter["kind"]>>("all");
  const [tag, setTag] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorFocus, setEditorFocus] = useState<boolean | DraftField>(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const sourceKey = params.get("source");
  const kindle = useKindleMarks();
  const [wordsOfSource, setWordsOfSource] = useState(false);
  const sourceWords = useMemo(() => kindle.words.filter(({ bookKey }) => bookKey === sourceKey), [kindle.words, sourceKey]);
  const sourcesByKey = useMemo(() => new Map(snapshot.sources.map((source) => [source.key, source])), [snapshot.sources]);
  const source = sourceKey && sourceKey !== LOOSE ? sourcesByKey.get(sourceKey) ?? null : null;
  const looseNotes = useMemo(() => snapshot.notes.filter((note) => !note.sourceKey && note.anchors.length === 0), [snapshot.notes]);

  const booksQuery = useQuery({
    queryKey: ["notes-library-books"],
    queryFn: fetchAllLibraryBooks,
    enabled: Boolean(window.api?.listBooks),
    staleTime: 60_000,
  });
  const booksByHash = useMemo(() => new Map((booksQuery.data ?? []).map((book) => [book.fileHash, book])), [booksQuery.data]);

  const openSource = useCallback((key: string | null) => {
    setSelectedId(null);
    setQuery("");
    setParams(key ? { source: key } : {}, { replace: false });
  }, [setParams]);

  // Changing book (also with the browser's back/forward) starts fresh.
  useEffect(() => {
    setSelectedId(null);
    setWordsOfSource(false);
  }, [sourceKey]);

  // "/" jumps to search from anywhere on the page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || target?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const scopeNotes = useMemo(() => {
    if (sourceKey === LOOSE) return looseNotes;
    if (sourceKey) return notesForSource(snapshot.notes, sourceKey);
    return snapshot.notes;
  }, [looseNotes, snapshot.notes, sourceKey]);

  const filter = useMemo<NoteFilter>(() => ({ query, colors, kind, tag }), [colors, kind, query, tag]);
  const filtersActive = Boolean(query.trim() || colors.length || kind !== "all" || tag);
  const visibleNotes = useMemo(
    () => sortNotes(filterNotes(scopeNotes, filter), source ? "text" : "recent", source?.key ?? null),
    [filter, scopeNotes, source],
  );
  const tags = useMemo(() => tagCounts(scopeNotes), [scopeNotes]);
  const linkCounts = useMemo(() => linkCountsOf(snapshot.links), [snapshot.links]);
  const selected = selectedId ? snapshot.notes.find((note) => note.id === selectedId) ?? null : null;

  /** Opens the reader at a passage (or at the note's source) with the Caderno beside it. */
  const openInReader = useCallback(async (note: Note, anchor?: NoteAnchor) => {
    const target = anchor ?? note.anchors.slice().sort((a, b) => a.position - b.position)[0];
    const key = target?.sourceKey ?? note.sourceKey;
    const noteSource = key ? sourcesByKey.get(key) : undefined;
    if (!noteSource) return;
    if (target) requestReveal(target);
    requestNoteFocus(note.id, false);
    if (noteSource.kind === "web") {
      if (!noteSource.url) return;
      navigate("/reading", { state: { fileHash: noteSource.key, webUrl: noteSource.url, fileName: noteSource.title, openNotebook: true, navigationId: crypto.randomUUID() } });
      return;
    }
    const book = booksByHash.get(noteSource.key);
    const launch = await resolveLibraryBook({ fileHash: noteSource.key, filePath: book?.filePath ?? noteSource.filePath ?? "" });
    if (launch) navigateToReader(navigate, { ...launch, openNotebook: true });
  }, [booksByHash, navigate, sourcesByKey]);

  const createNote = async () => {
    try {
      const note = await actions.create({ source: draftSourceOf(source), body: "" });
      clearFilters();
      if (!sourceKey && view !== "all") setView("all");
      select(note, true);
    } catch {
      toast.error(t("notes:errors.save"));
    }
  };

  const select = (note: Note, focus: boolean | DraftField = false) => {
    setSelectedId(note.id);
    setEditorFocus(focus);
  };

  const moveSelection = (delta: number) => {
    if (visibleNotes.length === 0) return;
    const index = visibleNotes.findIndex((note) => note.id === selectedId);
    const next = visibleNotes[Math.max(0, Math.min(visibleNotes.length - 1, index + delta))];
    if (next) select(next);
  };

  const clearFilters = () => {
    setQuery("");
    setColors([]);
    setKind("all");
    setTag(null);
  };

  const wordTitle = useCallback((word: BookWord) => booksByHash.get(word.bookKey)?.title ?? word.bookTitle, [booksByHash]);

  if (!notesAvailable()) {
    return <CenteredMessage>{t("notes:page.desktopOnly")}</CenteredMessage>;
  }

  const showShelf = !sourceKey && view === "books" && !filtersActive;
  const showGraph = !sourceKey && view === "graph";
  // A book known only by its words has no notes to show first.
  const showWords = sourceKey ? sourceWords.length > 0 && (wordsOfSource || scopeNotes.length === 0) : view === "words" && kindle.words.length > 0;
  const draftSource = draftSourceOf(source);

  const editor = selected ? (
    <NoteEditor
      key={selected.id}
      note={selected}
      allNotes={snapshot.notes}
      links={snapshot.links}
      sources={sourcesByKey}
      autoFocus={editorFocus}
      onOpenNote={(note) => select(note)}
      onReveal={(note, anchor) => void openInReader(note, anchor)}
      onDeleted={() => setSelectedId(null)}
    />
  ) : (
    <QuickDraft source={draftSource} onCreated={(note, field) => select(note, field)} />
  );

  let body: ReactNode;
  if (isLoading) {
    body = <CenteredMessage><Loader2 size={18} className="animate-spin" aria-label={t("common:status.loading")} /></CenteredMessage>;
  } else if (showWords) {
    body = (
      <BookWords
        words={sourceKey ? sourceWords : kindle.words}
        query={query}
        titleOf={wordTitle}
        onKnown={(word) => void kindle.setKnown(word).catch(() => toast.error(t("notes:errors.save")))}
        onOpenBook={sourceKey ? undefined : openSource}
      />
    );
  } else if (snapshot.notes.length === 0) {
    body = <EmptyNotes onNew={() => void createNote()} />;
  } else if (showShelf) {
    body = (
      <Shelf
        sources={snapshot.sources}
        looseCount={looseNotes.length}
        booksByHash={booksByHash}
        onOpen={openSource}
      />
    );
  } else if (showGraph) {
    body = (
      <div className="flex min-h-0 flex-1 border-t border-border/60">
        <div className="relative min-w-0 flex-1">
          <Suspense fallback={<CenteredMessage><Loader2 size={18} className="animate-spin" /></CenteredMessage>}>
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
        {selected && <div className="w-[min(460px,45%)] flex-shrink-0 border-l border-border/60">{editor}</div>}
      </div>
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1 border-t border-border/60">
        <ResizableColumns
          fixed="left"
          storageKey="notes_page_list_width"
          defaultWidth={340}
          minWidth={260}
          minOther={420}
          left={(
            <NoteList
              notes={visibleNotes}
              source={source}
              grouped={!source && filtersActive}
              sourcesByKey={sourcesByKey}
              selectedId={selectedId}
              linkCounts={linkCounts}
              filtered={filtersActive}
              onSelect={(note, reveal) => (reveal ? void openInReader(note) : select(note))}
              onReveal={(note, anchor) => void openInReader(note, anchor)}
              onKey={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  moveSelection(event.key === "ArrowDown" ? 1 : -1);
                } else if (event.key === "Enter" && selected) {
                  event.preventDefault();
                  select(selected, true);
                }
              }}
            />
          )}
          right={editor}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-foreground">
      <header className="flex-shrink-0 px-6 pb-4 pt-6 sm:px-10">
        <div className="flex min-h-9 items-center gap-3">
          {sourceKey ? (
            <>
              <button
                type="button"
                onClick={() => openSource(null)}
                title={t("notes:page.backToShelf")}
                aria-label={t("notes:page.backToShelf")}
                className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-foreground-muted hover:bg-surface-muted hover:text-foreground"
              >
                <ArrowLeft size={17} />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-xl font-semibold tracking-tight">
                  {sourceKey === LOOSE ? t("notes:notebook.looseNotes") : source?.title ?? (sourceWords[0] ? wordTitle(sourceWords[0]) : t("notes:page.title"))}
                </h1>
                <p className="text-xs text-foreground-subtle">{t("notes:notebook.count", { count: scopeNotes.length })}</p>
              </div>
              {sourceWords.length > 0 && scopeNotes.length > 0 && (
                <Segments
                  value={wordsOfSource ? "words" : "notes"}
                  onChange={(next) => setWordsOfSource(next === "words")}
                  className="shrink-0 [&>button]:flex-auto"
                  label={t("notes:notebook.viewLabel")}
                  items={[
                    { value: "notes", label: t("notes:page.title") },
                    { value: "words", label: `${t("notes:page.viewWords")} ${sourceWords.length}` },
                  ]}
                />
              )}
              {source && (
                <button
                  type="button"
                  onClick={() => {
                    const first = scopeNotes[0];
                    if (first) void openInReader(first, anchorsForSource(first, source.key)[0]);
                  }}
                  className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-medium text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                >
                  {source.kind === "web" ? <Globe size={14} /> : <BookOpen size={14} />}
                  {t("notes:page.openSource")}
                </button>
              )}
            </>
          ) : (
            <>
              <h1 className="flex-1 text-2xl font-semibold tracking-tight">{t("notes:page.title")}</h1>
              <ViewSwitch value={view} words={kindle.words.length > 0} onChange={(next) => { setView(next); setSelectedId(null); }} />
            </>
          )}
          {!sourceKey && kindle.enabled && (
            <button
              type="button"
              onClick={() => void kindle.bring()}
              disabled={kindle.bringing}
              title={t("notes:kindle.hint")}
              className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-md border border-border-strong px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-60"
            >
              {kindle.bringing ? <Loader2 size={14} className="animate-spin" /> : <Tablet size={14} />}
              <span className="hidden sm:inline">{t("notes:kindle.bring")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void createNote()}
            title={t("notes:notebook.newNote")}
            className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-md border border-border-strong px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            <Plus size={14} />
            <span className="hidden sm:inline">{t("notes:notebook.newNote")}</span>
          </button>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg bg-surface-muted/70 px-3.5 transition-colors focus-within:bg-surface-muted">
            <Search size={16} className="flex-shrink-0 text-foreground-subtle" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setQuery("");
                  event.currentTarget.blur();
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveSelection(1);
                } else if (event.key === "Enter" && visibleNotes[0]) {
                  select(selected && visibleNotes.includes(selected) ? selected : visibleNotes[0], true);
                }
              }}
              placeholder={source ? t("notes:page.searchIn", { title: source.title }) : t("notes:page.search")}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-foreground-subtle"
            />
            {query ? (
              <button type="button" onClick={() => setQuery("")} aria-label={t("notes:notebook.clearSearch")} className="text-foreground-subtle hover:text-foreground">
                <X size={14} />
              </button>
            ) : (
              <kbd className="rounded border border-border px-1.5 text-[10px] text-foreground-subtle">/</kbd>
            )}
          </label>
          <Filters
            colors={colors}
            onColors={setColors}
            kind={kind}
            onKind={setKind}
            tags={tags}
            tag={tag}
            onTag={setTag}
            active={filtersActive}
            onClear={clearFilters}
          />
        </div>
      </header>
      {body}
    </div>
  );
}

function draftSourceOf(source: NoteSourceSummary | null) {
  return source ? { key: source.key, kind: source.kind, title: source.title, url: source.url, fileType: source.fileType, filePath: source.filePath } : null;
}

function linkCountsOf(links: { noteAId: string; noteBId: string }[]) {
  const counts = new Map<string, number>();
  for (const link of links) {
    counts.set(link.noteAId, (counts.get(link.noteAId) ?? 0) + 1);
    counts.set(link.noteBId, (counts.get(link.noteBId) ?? 0) + 1);
  }
  return counts;
}

function CenteredMessage({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center px-8 text-center text-sm text-foreground-subtle">{children}</div>;
}

function ViewSwitch({ value, words, onChange }: { value: NotesView; words: boolean; onChange: (view: NotesView) => void }) {
  const { t } = useTranslation();
  const options: Array<[NotesView, string]> = [
    ["books", t("notes:page.viewBooks")],
    ["all", t("notes:page.viewAll")],
    ...(words ? [["words", t("notes:page.viewWords")] as [NotesView, string]] : []),
    ["graph", t("notes:page.viewGraph")],
  ];
  return (
    <div role="tablist" aria-label={t("notes:notebook.viewLabel")} className="flex items-center gap-0.5 text-sm">
      {options.map(([option, label]) => (
        <button
          key={option}
          type="button"
          role="tab"
          aria-selected={value === option}
          onClick={() => onChange(option)}
          className={`rounded-md px-3 py-1.5 transition-colors ${value === option ? "bg-surface-muted font-medium text-foreground" : "text-foreground-subtle hover:text-foreground"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * Every filter behind one "Filters" button (a badge counts the active ones),
 * so the page shows notes, not controls.
 */
function Filters({ colors, onColors, kind, onKind, tags, tag, onTag, active, onClear }: {
  colors: NoteColor[];
  onColors: (colors: NoteColor[]) => void;
  kind: NonNullable<NoteFilter["kind"]>;
  onKind: (kind: NonNullable<NoteFilter["kind"]>) => void;
  tags: Array<{ tag: string; count: number }>;
  tag: string | null;
  onTag: (tag: string | null) => void;
  active: boolean;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const activeCount = colors.length + (kind !== "all" ? 1 : 0) + (tag ? 1 : 0);
  const kinds: Array<[NonNullable<NoteFilter["kind"]>, string]> = [
    ["all", t("notes:notebook.kindAll")],
    ["written", t("notes:notebook.kindWritten")],
    ["highlights", t("notes:notebook.kindHighlights")],
  ];

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex h-10 items-center gap-2 rounded-lg px-3 text-sm transition-colors ${open || activeCount ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted/70 hover:text-foreground"}`}
      >
        <SlidersHorizontal size={15} />
        <span>{t("notes:page.filters")}</span>
        {activeCount > 0 && (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-semibold tabular-nums text-primary-foreground">{activeCount}</span>
        )}
        <ChevronDown size={14} className={`text-foreground-subtle transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="dialog" aria-label={t("notes:page.filters")} className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-border-strong bg-overlay p-3 text-sm shadow-2xl">
          <p className="mb-1.5 text-[11px] font-medium text-foreground-subtle">{t("notes:color.label")}</p>
          <div className="flex items-center gap-1" role="group" aria-label={t("notes:color.label")}>
            {NOTE_COLORS.map((color) => {
              const on = colors.includes(color);
              return (
                <button
                  key={color}
                  type="button"
                  aria-pressed={on}
                  title={t("notes:notebook.filterColor", { color: t(`notes:color.${color}`) })}
                  aria-label={t("notes:notebook.filterColor", { color: t(`notes:color.${color}`) })}
                  onClick={() => onColors(on ? colors.filter((item) => item !== color) : [...colors, color])}
                  className="grid h-8 w-8 place-items-center rounded-md hover:bg-surface-muted"
                >
                  <span
                    className={`h-4 w-4 rounded-full transition ${on ? "ring-2 ring-foreground/70 ring-offset-2 ring-offset-overlay" : colors.length ? "opacity-30" : ""}`}
                    style={{ backgroundColor: NOTE_SWATCHES[color] }}
                  />
                </button>
              );
            })}
          </div>

          <p className="mb-1.5 mt-3 text-[11px] font-medium text-foreground-subtle">{t("notes:notebook.kindLabel")}</p>
          <div className="flex rounded-md bg-surface-muted p-0.5" role="group" aria-label={t("notes:notebook.kindLabel")}>
            {kinds.map(([option, label]) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => onKind(option)}
                className={`flex-1 rounded-sm px-2 py-1 text-xs transition-colors ${kind === option ? "bg-surface text-foreground shadow-sm" : "text-foreground-muted hover:text-foreground"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {tags.length > 0 && (
            <>
              <p className="mb-1 mt-3 text-[11px] font-medium text-foreground-subtle">{t("notes:page.tags")}</p>
              <div className="max-h-40 overflow-y-auto" role="group" aria-label={t("notes:page.tags")}>
                {tags.map((item) => (
                  <button
                    key={item.tag}
                    type="button"
                    aria-pressed={tag === item.tag}
                    onClick={() => onTag(tag === item.tag ? null : item.tag)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${tag === item.tag ? "bg-primary-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
                  >
                    <span className="w-3.5">{tag === item.tag && <Check size={13} className="text-primary" />}</span>
                    <span className="min-w-0 flex-1 truncate">#{item.tag}</span>
                    <span className="tabular-nums text-foreground-subtle">{item.count}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {active && (
            <button type="button" onClick={onClear} className="mt-3 text-xs text-foreground-muted underline-offset-2 hover:text-foreground hover:underline">
              {t("notes:notebook.clearFilters")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Home: every annotated book as a cover, with how many notes it holds. */
function Shelf({ sources, looseCount, booksByHash, onOpen }: {
  sources: NoteSourceSummary[];
  looseCount: number;
  booksByHash: Map<string, BookWithThumbnail>;
  onOpen: (key: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const ordered = useMemo(
    () => [...sources].filter((source) => source.noteCount > 0).sort((a, b) => (b.lastNoteAt ?? "").localeCompare(a.lastNoteAt ?? "")),
    [sources],
  );
  const thumbnails = useThumbnails(ordered.map((source) => booksByHash.get(source.key)?.thumbnailPath));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-12 pt-2 sm:px-10">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-6 gap-y-8">
        {ordered.map((source) => {
          const book = booksByHash.get(source.key);
          const cover = book?.thumbnailPath ? thumbnails[book.thumbnailPath] : null;
          return (
            <li key={source.key}>
              <button type="button" onClick={() => onOpen(source.key)} className="group flex w-full flex-col text-left">
                <span className="relative block aspect-[2/3] w-full overflow-hidden rounded-md bg-surface-muted shadow-sm ring-1 ring-border/60 transition group-hover:ring-border-strong">
                  {cover ? (
                    <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center text-foreground-subtle">
                      {source.kind === "web" ? <Globe size={22} strokeWidth={1.5} /> : <BookOpen size={22} strokeWidth={1.5} />}
                      <span className="line-clamp-3 text-[11px] leading-snug">{source.kind === "web" && source.url ? hostOf(source.url) : source.title}</span>
                    </span>
                  )}
                  <span className="absolute bottom-1.5 right-1.5 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-foreground shadow-sm backdrop-blur">
                    {source.noteCount}
                  </span>
                </span>
                <span className="mt-2 line-clamp-2 text-[13px] font-medium leading-snug text-foreground group-hover:text-primary">{book?.title || source.title}</span>
                <span className="mt-0.5 text-[11px] text-foreground-subtle">
                  {t("notes:notebook.count", { count: source.noteCount })}
                  {source.lastNoteAt && ` · ${relativeTime(source.lastNoteAt, i18n.language)}`}
                </span>
              </button>
            </li>
          );
        })}
        {looseCount > 0 && (
          <li>
            <button type="button" onClick={() => onOpen(LOOSE)} className="group flex w-full flex-col text-left">
              <span className="relative flex aspect-[2/3] w-full items-center justify-center rounded-md bg-surface-muted/60 text-foreground-subtle ring-1 ring-dashed ring-border/60 transition group-hover:ring-border-strong">
                <NotebookPen size={24} strokeWidth={1.5} />
                <span className="absolute bottom-1.5 right-1.5 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-foreground shadow-sm">
                  {looseCount}
                </span>
              </span>
              <span className="mt-2 text-[13px] font-medium leading-snug text-foreground group-hover:text-primary">{t("notes:notebook.looseNotes")}</span>
              <span className="mt-0.5 text-[11px] text-foreground-subtle">{t("notes:page.looseHint")}</span>
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function NoteList({ notes, source, grouped, sourcesByKey, selectedId, linkCounts, filtered, onSelect, onReveal, onKey }: {
  notes: Note[];
  source: NoteSourceSummary | null;
  /** Search across every book: results come under their book's title. */
  grouped: boolean;
  sourcesByKey: Map<string, NoteSourceSummary>;
  selectedId: string | null;
  linkCounts: Map<string, number>;
  filtered: boolean;
  onSelect: (note: Note, reveal: boolean) => void;
  onReveal: (note: Note, anchor: NoteAnchor) => void;
  onKey: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!selectedId) return;
    listRef.current?.querySelector(`[data-note-card="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const sections = useMemo(() => {
    if (source) return groupByChapter(notes, source.key).map((section) => ({ key: section.key, label: section.chapter, notes: section.notes }));
    if (!grouped) return [{ key: "all", label: null, notes }];
    const bySource = new Map<string, Note[]>();
    for (const note of notes) {
      const key = note.sourceKey ?? note.anchors[0]?.sourceKey ?? "";
      bySource.set(key, [...(bySource.get(key) ?? []), note]);
    }
    return [...bySource.entries()].map(([key, items]) => ({
      key,
      label: key ? sourcesByKey.get(key)?.title ?? null : t("notes:notebook.looseNotes"),
      notes: items,
    }));
  }, [grouped, notes, source, sourcesByKey, t]);

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={t("notes:notebook.listLabel")}
      tabIndex={0}
      onKeyDown={onKey}
      className="h-full overflow-y-auto px-3 py-3 focus:outline-none sm:pl-8"
    >
      {notes.length === 0 ? (
        <p className="px-3 py-10 text-center text-sm text-foreground-subtle">{filtered ? t("notes:notebook.noMatches") : t("notes:page.emptySource")}</p>
      ) : sections.map((section) => (
        <section key={section.key} className="mb-3">
          {section.label && (
            <h3 className="sticky top-0 z-10 truncate bg-surface/95 px-3 py-1 text-[11px] font-medium text-foreground-subtle backdrop-blur">
              {section.label}
              {grouped && <span className="ml-1.5 tabular-nums opacity-70">{section.notes.length}</span>}
            </h3>
          )}
          <div className="space-y-0.5">
            {section.notes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                sourceKey={source?.key ?? null}
                selected={note.id === selectedId}
                sourceTitle={!source && !grouped && note.sourceKey ? sourcesByKey.get(note.sourceKey)?.title : null}
                linkCount={linkCounts.get(note.id) ?? 0}
                onSelect={onSelect}
                onReveal={onReveal}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function EmptyNotes({ onNew }: { onNew: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10 sm:px-10">
      <WelcomePanel
        icon={<NotebookPen size={28} strokeWidth={1.75} />}
        title={t("notes:page.welcome.title")}
        actions={(
          <>
            <WelcomeAction primary icon={<BookOpen size={16} />} onClick={() => navigate("/library")}>{t("notes:page.welcome.openBook")}</WelcomeAction>
            <WelcomeAction icon={<Plus size={16} />} onClick={onNew}>{t("notes:notebook.newNote")}</WelcomeAction>
          </>
        )}
        steps={[
          { icon: <TextSelect size={16} />, title: t("notes:page.welcome.step1"), body: t("notes:page.welcome.step1Body") },
          { icon: <Highlighter size={16} />, title: t("notes:page.welcome.step2"), body: t("notes:page.welcome.step2Body") },
          { icon: <Search size={16} />, title: t("notes:page.welcome.step3"), body: t("notes:page.welcome.step3Body") },
        ]}
      />
    </div>
  );
}
