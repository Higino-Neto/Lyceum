import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Globe, Loader2, Plus, Waypoints } from "lucide-react";
import toast from "react-hot-toast";
import { fetchAllLibraryBooks } from "../../../components/library/fetchAllLibraryBooks";
import { Segments } from "../../../components/ui/Segments";
import {
  filterNotes, groupByChapter, isWideNote, LOOSE_NOTES, newestFirst, notesForSource, shownPassage, tagCounts, wallBooks,
  type Note, type NoteAnchor, type WallBook,
} from "../../../core/notes";
import { useKindleMarks } from "../../../features/kindle/useKindleMarks";
import { notesAvailable, useNoteActions, useNotesSnapshot } from "../../../features/notes/useNotes";
import { useOpenSource } from "../../../features/notes/useOpenSource";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTranslation } from "../../../i18n";
import { useThumbnails } from "../../DashboardPage/hooks/useDashboardData";
import { EmptyNotes } from "../EmptyNotes";
import { WordsWall } from "../words/WordsWall";
import { BookColumn, Cover, type ColumnItem } from "./BookColumn";
import { NOTE_DRAG, OpenNote, type OpenNoteHandle } from "./OpenNote";
import { useColumns } from "./useColumns";
import { reveal, useWallMotion } from "./useWallMotion";
import { ChapterList, WallFilters } from "./WallFilters";
import { ABOUT, countFilters, NO_FILTER } from "./wallFilter";
import { AllBooksWall, BookWall, PlainWall, type OpenOnWall } from "./WallSections";
import "./wall.css";

const NotesGraph = lazy(() => import("../../../features/notes/ui/notebook/NotesGraph"));

/** In the address, every book; without one, the last book seen. */
const ALL = "all";
/** Notes from which a book gets a list of its chapters. */
const MANY_NOTES = 40;
const NONE_FOLDED: string[] = [];
/** Wide enough to read at once. */
const LONG_TEXT = 260;

interface Opened {
  id: string;
  /** Keeps the note being written on the screen while it goes from new to saved. */
  session: number;
  width: number;
  closed: number;
}

/**
 * The Notes page as a wall: the books on the left and, beside them, the notes
 * of the chosen one hung like sticky notes, in the order of the book.
 */
export default function NotesWallPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { snapshot, isLoading } = useNotesSnapshot();
  const actions = useNoteActions();
  const kindle = useKindleMarks();
  const [lastSeen, setLastSeen] = useLocalStorage<string>("notes_wall_book", ALL);
  const [foldedByBook, setFoldedByBook] = useLocalStorage<Record<string, string[]>>("notes_wall_folded", {});
  const [tab, setTab] = useLocalStorage<"notes" | "words">("notes_tab", "notes");
  const [filter, setFilter] = useState(NO_FILTER);
  const [typed, setTyped] = useState("");
  // A search starts in every book; clearing it goes back to the one that was open.
  const [searchBook, setSearchBook] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const [graph, setGraph] = useState(false);
  const query = useDeferredValue(typed.trim());
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [wide, setWide] = useState(false);
  const [picking, setPicking] = useState(false);
  /** A new note, which only exists here until something is written in it. */
  const [draft, setDraft] = useState<Note | null>(null);
  const openNoteRef = useRef<OpenNoteHandle | null>(null);
  const pressedOutside = useRef(false);
  const { element: wall, ref: wallRef, size } = useColumns();

  const showWords = tab === "words" && kindle.enabled;
  const { data: libraryBooks } = useQuery({
    queryKey: ["notes-library-books"],
    queryFn: fetchAllLibraryBooks,
    enabled: Boolean(window.api?.listBooks),
    staleTime: 60_000,
  });
  const booksByHash = useMemo(() => new Map((libraryBooks ?? []).map((book) => [book.fileHash, book])), [libraryBooks]);
  const openSource = useOpenSource(booksByHash);
  const sources = useMemo(() => new Map(snapshot.sources.map((source) => [source.key, source])), [snapshot.sources]);

  const notesOf = useCallback((notes: Note[], key: string) => (key === LOOSE_NOTES
    ? notes.filter((note) => !note.sourceKey && note.anchors.length === 0)
    : notesForSource(notes, key)), []);

  const titleOf = useCallback((key: string) => (key === LOOSE_NOTES
    ? t("notes:wall.loose")
    : booksByHash.get(key)?.title || sources.get(key)?.title || t("notes:untitled")), [booksByHash, sources, t]);

  // What was open can have been deleted since.
  const wanted = params.get("source") ?? lastSeen;
  const exists = wanted === LOOSE_NOTES
    ? draft?.sourceKey === null || snapshot.notes.some((note) => !note.sourceKey && note.anchors.length === 0)
    : sources.has(wanted);
  const openBook = exists ? wanted : null;
  const book = query ? searchBook : openBook;

  const select = (key: string | null) => {
    leave();
    setGraph(false);
    if (typed.trim()) {
      setSearchBook(key);
    } else {
      setLastSeen(key ?? ALL);
      setParams({ source: key ?? ALL });
    }
  };
  const search = (text: string) => {
    if (!typed.trim()) setSearchBook(null);
    setTyped(text);
  };

  useEffect(() => {
    scroller?.scrollTo({ top: 0 });
    setSmall(false);
  }, [book, showWords, query, filter, scroller]);

  // "/" goes to the search from anywhere on the page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || (event.target as HTMLElement | null)?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const searching = Boolean(query) || countFilters(filter) > 0;
  // The new note is on the wall as any other.
  const notes = useMemo(
    () => (draft && !snapshot.notes.some(({ id }) => id === draft.id) ? [...snapshot.notes, draft] : snapshot.notes),
    [draft, snapshot.notes],
  );
  const openId = opened?.id ?? null;
  const found = useMemo(() => {
    const matches = filterNotes(notes, { query, kind: filter.mine ? "written" : "all", colors: filter.color ? [filter.color] : [], tag: filter.tag });
    // The open note stays, whatever is searched: it may be waiting for a passage to quote.
    const open = openId && !matches.some(({ id }) => id === openId) ? notes.find(({ id }) => id === openId) : undefined;
    return open ? [...matches, open] : matches;
  }, [filter, notes, openId, query]);
  const inOrder = useStableOrder();
  const allBooks = useMemo(() => {
    const books = inOrder(wallBooks(found));
    const openBook = query ? books.findIndex((one) => one.notes.some(({ id }) => id === openId)) : -1;
    return openBook > 0 ? [books[openBook]!, ...books.filter((_, index) => index !== openBook)] : books;
  }, [found, inOrder, openId, query]);
  const shown = useMemo(() => (book ? notesOf(found, book) : found), [book, found, notesOf]);
  const tags = useMemo(() => tagCounts(book && !query ? notesOf(snapshot.notes, book) : snapshot.notes), [book, notesOf, query, snapshot.notes]);
  const links = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { noteAId, noteBId } of snapshot.links) for (const id of [noteAId, noteBId]) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }, [snapshot.links]);

  const covers = useThumbnails(useMemo(() => [...sources.keys()].map((key) => booksByHash.get(key)?.thumbnailPath), [booksByHash, sources]));
  const itemOf = useCallback((key: string, count: number): ColumnItem => {
    const path = booksByHash.get(key)?.thumbnailPath;
    return { key, count, title: titleOf(key), cover: path ? covers[path] : null, kind: key === LOOSE_NOTES ? "loose" : sources.get(key)?.kind ?? "book" };
  }, [booksByHash, covers, sources, titleOf]);
  const items = useMemo(
    () => inOrder(wallBooks(notes)).map(({ key }) => itemOf(key, notesOf(found, key).length)),
    [found, inOrder, itemOf, notes, notesOf],
  );

  const folded = (book && foldedByBook[book]) || NONE_FOLDED;
  const fold = (chapters: string[], close: boolean) => {
    if (!book) return;
    const others = folded.filter((chapter) => !chapters.includes(chapter));
    setFoldedByBook({ ...foldedByBook, [book]: close ? [...others, ...chapters] : others });
  };
  const chapters = useMemo(() => {
    if (!book || book === LOOSE_NOTES || shown.length <= MANY_NOTES) return [];
    const counts = new Map<string, number>();
    for (const { chapter, notes } of groupByChapter(shown, book)) if (chapter) counts.set(chapter, (counts.get(chapter) ?? 0) + notes.length);
    return [...counts].map(([name, count]) => ({ name, count }));
  }, [book, shown]);
  const goToChapter = (name: string) => {
    fold([name], false);
    // Sections off the screen only have their real height once drawn, so the way there settles in a second step.
    const go = () => {
      const sections = [...(wall?.querySelectorAll<HTMLElement>("section[data-chapters]") ?? [])];
      sections.find((section) => (JSON.parse(section.dataset.chapters!) as string[]).includes(name))?.scrollIntoView({ block: "start" });
    };
    requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
  };

  const capture = useWallMotion(wall, scroller, openId, wide);
  const session = useRef(0);
  const focused = useRef(0);
  const show = (note: Note, isNew = false) => {
    capture(isNew ? null : note.id);
    session.current += 1;
    const written = note.anchors.length === 0;
    setOpened({ id: note.id, session: session.current, closed: isWideNote(note) ? 2 : 1, width: written && note.body.length > LONG_TEXT ? 3 : 2 });
    setWide(false);
    setPicking(false);
    if (!isNew) setDraft(null);
  };
  /** Closes the note without moving anything: the wall itself is changing. */
  const leave = () => {
    setOpened(null);
    setDraft(null);
    setPicking(false);
    setWide(false);
  };
  const close = () => {
    if (!opened) return;
    const { id } = opened;
    capture(id);
    leave();
    requestAnimationFrame(() => wall?.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
  };

  /** A note reached from another one: on this wall, or on the one of its book. */
  const goToNote = (note: Note) => {
    setGraph(false);
    if (wall?.querySelector(`[data-note="${CSS.escape(note.id)}"]`)) {
      show(note);
      return;
    }
    const key = note.sourceKey ?? note.anchors[0]?.sourceKey ?? LOOSE_NOTES;
    setTyped("");
    setFilter(NO_FILTER);
    setLastSeen(key);
    setParams({ source: key });
    const chapter = shownPassage(note, key)?.chapter ?? null;
    const names = [ABOUT, ...(chapter ? [chapter] : [])];
    setFoldedByBook((all) => ({ ...all, [key]: (all[key] ?? NONE_FOLDED).filter((name) => !names.includes(name)) }));
    show(note);
    setArriving(note.id);
  };
  const [arriving, setArriving] = useState<string | null>(null);
  useEffect(() => {
    if (!arriving || !wall || !scroller) return;
    const go = () => {
      const element = wall.querySelector<HTMLElement>(`[data-note="${CSS.escape(arriving)}"]`);
      if (element) reveal(element, scroller);
    };
    // Twice: what was off the screen only has its real height once drawn.
    const frame = requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
    setArriving(null);
    return () => cancelAnimationFrame(frame);
  }, [arriving, scroller, wall]);

  const startNote = () => {
    const key = !book || book === LOOSE_NOTES || !sources.has(book) ? null : book;
    const now = new Date().toISOString();
    const note: Note = { id: `note-${crypto.randomUUID()}`, sourceKey: key, title: null, body: "", color: "yellow", tags: [], anchors: [], citations: [], createdAt: now, updatedAt: now };
    const home = key ?? LOOSE_NOTES;
    setTyped("");
    setFilter(NO_FILTER);
    setTab("notes");
    setGraph(false);
    if (home !== openBook) {
      setLastSeen(home);
      setParams({ source: home });
    }
    if (folded.includes(ABOUT)) fold([ABOUT], false);
    setDraft(note);
    show(note, true);
    setArriving(note.id);
  };

  const readAt = useCallback((note: Note, anchor: NoteAnchor) => {
    const target = sources.get(anchor.sourceKey);
    if (target) void openSource(target, { note, anchor });
  }, [openSource, sources]);
  const canRead = useCallback((key: string) => {
    const target = sources.get(key);
    return target?.kind === "web" ? Boolean(target.url) : booksByHash.has(key);
  }, [booksByHash, sources]);

  // Escape and N, from anywhere but a field; the open note takes Escape in its own.
  const keys = useRef({ close, startNote, stopPicking: () => setPicking(false), opened, picking, writes: false });
  keys.current = { close, startNote, stopPicking: () => setPicking(false), opened, picking, writes: !showWords && snapshot.notes.length > 0 };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const { close: shut, startNote: start, stopPicking, opened: open, picking: picks, writes } = keys.current;
      const target = event.target as HTMLElement | null;
      if (event.key === "Escape" && open) {
        if (target?.closest("[data-lyceum-floating], nav")) return;
        event.preventDefault();
        if (picks) stopPicking();
        else shut();
      } else if (event.key.toLowerCase() === "n" && !event.ctrlKey && !event.metaKey && !event.altKey && writes && !open && !target?.closest("input, textarea, [contenteditable='true'], [role=dialog], [data-lyceum-floating]")) {
        event.preventDefault();
        start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!notesAvailable()) {
    return <p className="grid h-full place-items-center px-8 text-center text-sm text-foreground-subtle">{t("notes:page.desktopOnly")}</p>;
  }
  if (isLoading) {
    return <div className="grid h-full place-items-center text-foreground-subtle"><Loader2 size={18} className="animate-spin" aria-label={t("common:status.loading")} /></div>;
  }

  const source = book ? sources.get(book) ?? null : null;
  const current = book ? itemOf(book, 0) : null;
  const author = book ? booksByHash.get(book)?.author : null;
  const canOpen = Boolean(source && canRead(source.key));
  const bookCount = items.filter(({ kind }) => kind === "book").length;
  const openNote = opened ? notes.find(({ id }) => id === opened.id) : undefined;
  const openKey = openNote ? openNote.sourceKey ?? openNote.anchors[0]?.sourceKey ?? null : null;
  const open: OpenOnWall | null = opened && openNote ? {
    id: opened.id,
    width: wide ? size.columns : opened.width,
    closed: opened.closed,
    draw: (place) => (
      <OpenNote
        key={opened.session}
        ref={openNoteRef}
        note={openNote}
        isNew={!snapshot.notes.some(({ id }) => id === opened.id)}
        takeFocus={() => {
          // A search can draw the open note somewhere else: that must not take the caret from it.
          const first = focused.current !== opened.session;
          focused.current = opened.session;
          return first;
        }}
        source={(openKey && sources.get(openKey)) || null}
        sourceKey={book && book !== LOOSE_NOTES ? book : openKey}
        allNotes={snapshot.notes}
        links={snapshot.links}
        titleOf={titleOf}
        canRead={canRead}
        onRead={readAt}
        onOpenNote={goToNote}
        onClose={close}
        onGone={() => { capture(null); leave(); }}
        picking={picking}
        onPicking={setPicking}
        wide={wide}
        onWide={(next) => { capture(opened.id); setWide(next); }}
        {...place}
      />
    ),
  } : null;
  const shared = { query, links, size, open };
  const isWeb = source?.kind === "web";
  const blank = (label: string, first = false) => (searching || draft ? undefined : { label, first, onPress: startNote });

  const tabs = kindle.enabled && (
    <Segments<"notes" | "words">
      value={showWords ? "words" : "notes"}
      onChange={(next) => { leave(); setTab(next); }}
      label={t("notes:notebook.viewLabel")}
      className="h-10 shrink-0 [&>button]:flex-auto [&>button]:px-3.5 [&>button]:text-sm"
      items={[{ value: "notes", label: t("notes:wall.notes") }, { value: "words", label: t("notes:wall.words") }]}
    />
  );
  if (showWords) return <WordsWall kindle={kindle} tabs={tabs} titleOf={({ bookKey, bookTitle }) => booksByHash.get(bookKey)?.title || bookTitle} />;

  return (
    <div className="notes-wall flex h-full min-h-0 flex-col bg-background text-foreground min-[901px]:flex-row">
      <BookColumn
        searchRef={searchRef}
        query={typed}
        onQuery={search}
        searchLabel={t("notes:wall.search")}
        allLabel={t("notes:wall.all")}
        allCount={found.length}
        items={items}
        selected={book}
        onSelect={select}
        kindle={kindle.enabled ? { busy: kindle.bringing, bring: () => void kindle.bring() } : undefined}
      />
      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <header className={`absolute left-0 right-3 top-0 z-[5] flex items-center gap-3 bg-background pl-4 pr-3 transition-[height] duration-200 motion-reduce:transition-none min-[901px]:pl-11 min-[901px]:pr-8 ${small ? "h-[60px] border-b border-border" : "h-[104px]"}`}>
          {current && <Cover item={current} className={`mr-1.5 transition-[width,height] duration-200 max-[900px]:hidden motion-reduce:transition-none ${small ? "h-[39px] w-[26px] text-sm" : current.kind === "book" ? "h-[66px] w-11 text-xl" : "h-11 w-11"}`} />}
          <div className="min-w-0 flex-1">
            <h1 title={current?.title} className={`truncate font-bold tracking-tight ${small ? "text-[17px]" : "text-2xl leading-tight"}`}>{current?.title ?? t("notes:wall.all")}</h1>
            {!small && (author || !book) && <p className="mt-0.5 truncate text-sm text-foreground-muted">{book ? author : t("notes:wall.books", { count: bookCount })}</p>}
          </div>
          {tabs}
          <button
            type="button"
            onClick={startNote}
            title={`${t("notes:notebook.newNote")} (N)`}
            className="flex h-10 shrink-0 items-center gap-2 rounded-lg bg-surface-muted px-3 text-sm font-semibold text-foreground hover:bg-border min-[1241px]:px-3.5"
          >
            <Plus size={17} />
            <span className="max-[1240px]:sr-only">{t("notes:wall.newNote")}</span>
          </button>
          {chapters.length > 1 && <ChapterList chapters={chapters} onGo={goToChapter} />}
          <WallFilters value={filter} onChange={setFilter} tags={tags} />
          {!book && snapshot.notes.length > 0 && (
            <button
              type="button"
              aria-pressed={graph}
              onClick={() => { leave(); setSmall(false); setGraph(!graph); }}
              title={t("notes:page.viewGraph")}
              aria-label={t("notes:page.viewGraph")}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground aria-pressed:bg-surface-muted aria-pressed:text-foreground"
            >
              <Waypoints size={18} />
            </button>
          )}
          {source && canOpen && (
            <button
              type="button"
              onClick={() => void openSource(source)}
              title={source.kind === "web" ? t("notes:wall.openPage") : t("notes:wall.resume")}
              className="flex h-10 shrink-0 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary-hover min-[1241px]:px-4"
            >
              {source.kind === "web" ? <Globe size={17} /> : <BookOpen size={17} />}
              <span className="max-[1240px]:sr-only">{source.kind === "web" ? t("notes:wall.openPage") : t("notes:wall.resume")}</span>
            </button>
          )}
        </header>

        {graph && !book ? (
          <div className="h-full pt-[104px]">
            <div className="relative h-full border-t border-border">
              <Suspense fallback={<div className="grid h-full place-items-center text-foreground-subtle"><Loader2 size={18} className="animate-spin" /></div>}>
                <NotesGraph
                  notes={found}
                  allNotes={snapshot.notes}
                  links={snapshot.links}
                  sources={snapshot.sources}
                  selectedId={null}
                  onSelect={(note) => { if (note) goToNote(note); }}
                  onLink={(from, to) => void actions.link(from, to).catch(() => toast.error(t("notes:errors.save")))}
                />
              </Suspense>
            </div>
          </div>
        ) : (
          <div
            ref={setScroller}
            onPointerDown={(event) => { pressedOutside.current = !(event.target as HTMLElement).closest("button, [data-open]"); }}
            onClick={(event) => {
              const target = event.target as HTMLElement;
              const tile = target.closest<HTMLElement>("[data-note]:not([data-open])");
              const note = tile && notes.find(({ id }) => id === tile.dataset.note);
              if (note && picking) {
                if (note.anchors.length === 0) return;
                openNoteRef.current?.quote(note);
                setPicking(false);
              } else if (note) {
                show(note);
              } else if (opened && pressedOutside.current && target.isConnected && !target.closest("button, [data-open]")) {
                // Selecting text that ends outside of the note is not a click outside of it.
                close();
              }
            }}
            onDragStart={(event) => {
              const tile = (event.target as HTMLElement).closest<HTMLElement>("[data-note]:not([data-open])");
              if (!tile?.dataset.note || !opened) {
                if (tile) event.preventDefault();
                return;
              }
              event.dataTransfer.setData(NOTE_DRAG, tile.dataset.note);
              event.dataTransfer.effectAllowed = "copy";
            }}
            data-picking={picking || undefined}
            onScroll={(event) => {
              const { scrollTop } = event.currentTarget;
              setSmall((now) => (now ? scrollTop > 4 : scrollTop > 24));
            }}
            className="h-full overflow-y-auto"
          >
            {/* The room for the header is inside: on the scroller it would push the titles that stick. */}
            <div className="px-4 pb-[30vh] pt-[112px] min-[901px]:px-11">
              <div ref={wallRef} className="mx-auto max-w-[1244px]">
                {notes.length === 0 ? <EmptyNotes onNew={startNote} /> : shown.length === 0 ? (
                  <p className="pt-[12vh] text-center text-foreground-muted">
                    {query ? t("notes:wall.noResults", { query }) : searching ? t("notes:notebook.noMatches") : t("notes:page.emptySource")}
                  </p>
                ) : !book ? (
                  <AllBooksWall books={allBooks} titleOf={titleOf} onOpen={select} searching={searching} {...shared} />
                ) : book === LOOSE_NOTES ? (
                  <PlainWall notes={newestFirst(shown)} sourceKey={null} blank={blank(t("notes:wall.writeLoose"), true)} {...shared} />
                ) : (
                  <BookWall
                    notes={shown}
                    sourceKey={book}
                    aboutLabel={isWeb ? t("notes:wall.aboutPage") : t("notes:wall.about")}
                    blank={blank(isWeb ? t("notes:wall.writePage") : t("notes:wall.writeBook"))}
                    folded={folded} onFold={fold} searching={searching} {...shared} />
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

/** Books in the order they had when the page opened: writing in one does not move it. */
function useStableOrder() {
  const order = useRef<string[]>([]);
  return useCallback((books: WallBook[]) => {
    const known = new Set(order.current);
    const added = books.map(({ key }) => key).filter((key) => !known.has(key));
    if (added.length > 0) order.current = [...added, ...order.current];
    const place = new Map(order.current.map((key, index) => [key, index]));
    return [...books].sort((a, b) => place.get(a.key)! - place.get(b.key)!);
  }, []);
}
