import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { BookOpen, Globe, Loader2 } from "lucide-react";
import { fetchAllLibraryBooks } from "../../../components/library/fetchAllLibraryBooks";
import { Segments } from "../../../components/ui/Segments";
import { filterNotes, groupByChapter, LOOSE_NOTES, newestFirst, notesForSource, tagCounts, wallBooks, type Note } from "../../../core/notes";
import { useKindleMarks, type BookWord } from "../../../features/kindle/useKindleMarks";
import { notesAvailable, useNotesSnapshot } from "../../../features/notes/useNotes";
import { useOpenSource } from "../../../features/notes/useOpenSource";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTranslation } from "../../../i18n";
import { useThumbnails } from "../../DashboardPage/hooks/useDashboardData";
import BookWords from "../BookWords";
import { EmptyNotes } from "../EmptyNotes";
import { BookColumn, Cover, type ColumnItem } from "./BookColumn";
import { useColumns } from "./useColumns";
import { ChapterList, WallFilters } from "./WallFilters";
import { countFilters, NO_FILTER } from "./wallFilter";
import { AllBooksWall, BookWall, PlainWall } from "./WallSections";
import "./wall.css";

/** In the address, every book; without one, the last book seen. */
const ALL = "all";
/** Notes from which a book gets a list of its chapters. */
const MANY_NOTES = 40;
const NONE_FOLDED: string[] = [];

/**
 * The Notes page as a wall: the books on the left and, beside them, the notes
 * of the chosen one hung like sticky notes, in the order of the book.
 */
export default function NotesWallPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { snapshot, isLoading } = useNotesSnapshot();
  const kindle = useKindleMarks();
  const [lastSeen, setLastSeen] = useLocalStorage<string>("notes_wall_book", ALL);
  const [foldedByBook, setFoldedByBook] = useLocalStorage<Record<string, string[]>>("notes_wall_folded", {});
  const [tab, setTab] = useState<"notes" | "words">("notes");
  const [filter, setFilter] = useState(NO_FILTER);
  const [typed, setTyped] = useState("");
  // A search starts in every book; clearing it goes back to the one that was open.
  const [searchBook, setSearchBook] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const query = useDeferredValue(typed.trim());
  const searchRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { element: wall, ref: wallRef, columns } = useColumns();

  const showWords = tab === "words" && kindle.words.length > 0;
  const { data: libraryBooks } = useQuery({
    queryKey: ["notes-library-books"],
    queryFn: fetchAllLibraryBooks,
    enabled: Boolean(window.api?.listBooks),
    staleTime: 60_000,
  });
  const booksByHash = useMemo(() => new Map((libraryBooks ?? []).map((book) => [book.fileHash, book])), [libraryBooks]);
  const openSource = useOpenSource(booksByHash);
  const sources = useMemo(() => new Map(snapshot.sources.map((source) => [source.key, source])), [snapshot.sources]);
  const wordBooks = useMemo(() => new Map(kindle.words.map(({ bookKey, bookTitle }) => [bookKey, bookTitle])), [kindle.words]);

  const notesOf = useCallback((notes: Note[], key: string) => (key === LOOSE_NOTES
    ? notes.filter((note) => !note.sourceKey && note.anchors.length === 0)
    : notesForSource(notes, key)), []);

  const titleOf = useCallback((key: string) => (key === LOOSE_NOTES
    ? t("notes:wall.loose")
    : booksByHash.get(key)?.title || sources.get(key)?.title || wordBooks.get(key) || t("notes:untitled")), [booksByHash, sources, t, wordBooks]);

  // What was open can have been deleted since.
  const wanted = params.get("source") ?? lastSeen;
  const exists = wanted === LOOSE_NOTES
    ? snapshot.notes.some((note) => !note.sourceKey && note.anchors.length === 0)
    : sources.has(wanted) || wordBooks.has(wanted);
  const openBook = exists ? wanted : null;
  const book = query ? searchBook : openBook;

  const select = (key: string | null) => {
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
    scrollRef.current?.scrollTo({ top: 0 });
    setSmall(false);
  }, [book, showWords, query, filter]);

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
  const found = useMemo(
    () => filterNotes(snapshot.notes, { query, kind: filter.mine ? "written" : "all", colors: filter.color ? [filter.color] : [], tag: filter.tag }),
    [filter, query, snapshot.notes],
  );
  const allBooks = useMemo(() => wallBooks(found), [found]);
  const shown = useMemo(() => (book ? notesOf(found, book) : found), [book, found, notesOf]);
  const tags = useMemo(() => tagCounts(book && !query ? notesOf(snapshot.notes, book) : snapshot.notes), [book, notesOf, query, snapshot.notes]);
  const links = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { noteAId, noteBId } of snapshot.links) for (const id of [noteAId, noteBId]) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }, [snapshot.links]);
  const wordsHere = useMemo(() => (book ? kindle.words.filter(({ bookKey }) => bookKey === book) : kindle.words), [book, kindle.words]);

  const covers = useThumbnails(useMemo(() => [...sources.keys(), ...wordBooks.keys()].map((key) => booksByHash.get(key)?.thumbnailPath), [booksByHash, sources, wordBooks]));
  const itemOf = useCallback((key: string, count: number): ColumnItem => {
    const path = booksByHash.get(key)?.thumbnailPath;
    return { key, count, title: titleOf(key), cover: path ? covers[path] : null, kind: key === LOOSE_NOTES ? "loose" : sources.get(key)?.kind ?? "book" };
  }, [booksByHash, covers, sources, titleOf]);
  const items = useMemo(() => {
    if (showWords) {
      const counts = new Map<string, number>();
      for (const { bookKey } of kindle.words) counts.set(bookKey, (counts.get(bookKey) ?? 0) + 1);
      return [...counts].map(([key, count]) => itemOf(key, count));
    }
    return wallBooks(snapshot.notes).map(({ key }) => itemOf(key, notesOf(found, key).length));
  }, [found, itemOf, kindle.words, notesOf, showWords, snapshot.notes]);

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

  if (!notesAvailable()) {
    return <p className="grid h-full place-items-center px-8 text-center text-sm text-foreground-subtle">{t("notes:page.desktopOnly")}</p>;
  }
  if (isLoading) {
    return <div className="grid h-full place-items-center text-foreground-subtle"><Loader2 size={18} className="animate-spin" aria-label={t("common:status.loading")} /></div>;
  }

  const source = book ? sources.get(book) ?? null : null;
  const current = book ? itemOf(book, 0) : null;
  const author = book ? booksByHash.get(book)?.author : null;
  const canOpen = source?.kind === "web" ? Boolean(source.url) : Boolean(source && booksByHash.has(source.key));
  const bookCount = items.filter(({ kind }) => kind === "book").length;
  const shared = { query, links, columns };

  return (
    <div className="notes-wall flex h-full min-h-0 flex-col bg-background text-foreground min-[901px]:flex-row">
      <BookColumn
        searchRef={searchRef}
        query={typed}
        onQuery={search}
        searchLabel={showWords ? t("notes:wall.searchWords") : t("notes:wall.search")}
        allLabel={showWords ? t("notes:wall.allBooks") : t("notes:wall.all")}
        allCount={showWords ? kindle.words.length : found.length}
        items={items}
        selected={book}
        onSelect={select}
        kindle={kindle.enabled ? { busy: kindle.bringing, bring: () => void kindle.bring() } : undefined}
      />
      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <header className={`absolute left-0 right-3 top-0 z-[5] flex items-center gap-3 bg-background pl-4 pr-3 transition-[height] duration-200 motion-reduce:transition-none min-[901px]:pl-11 min-[901px]:pr-8 ${small ? "h-[60px] border-b border-border" : "h-[104px]"}`}>
          {current && <Cover item={current} className={`mr-1.5 transition-[width,height] duration-200 max-[900px]:hidden motion-reduce:transition-none ${small ? "h-[39px] w-[26px] text-sm" : current.kind === "book" ? "h-[66px] w-11 text-xl" : "h-11 w-11"}`} />}
          <div className="min-w-0 flex-1">
            <h1 title={current?.title} className={`truncate font-bold tracking-tight ${small ? "text-[17px]" : "text-2xl leading-tight"}`}>{current?.title ?? (showWords ? t("notes:wall.allBooks") : t("notes:wall.all"))}</h1>
            {!small && (author || !book) && <p className="mt-0.5 truncate text-sm text-foreground-muted">{book ? author : t("notes:wall.books", { count: bookCount })}</p>}
          </div>
          {kindle.words.length > 0 && (
            <Segments<"notes" | "words">
              value={showWords ? "words" : "notes"}
              onChange={setTab}
              label={t("notes:notebook.viewLabel")}
              className="h-10 shrink-0 [&>button]:flex-auto [&>button]:px-3.5 [&>button]:text-sm"
              items={[{ value: "notes", label: t("notes:wall.notes") }, { value: "words", label: t("notes:wall.words") }]}
            />
          )}
          {!showWords && chapters.length > 1 && <ChapterList chapters={chapters} onGo={goToChapter} />}
          {!showWords && <WallFilters value={filter} onChange={setFilter} tags={tags} />}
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

        {showWords ? (
          <div className="flex h-full flex-col pt-[104px]">
            <BookWords
              words={wordsHere}
              query={query}
              titleOf={(word: BookWord) => titleOf(word.bookKey)}
              onKnown={(word) => void kindle.setKnown(word).catch(() => toast.error(t("notes:errors.save")))}
              onOpenBook={book ? undefined : select}
            />
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={(event) => {
              const { scrollTop } = event.currentTarget;
              setSmall((now) => (now ? scrollTop > 4 : scrollTop > 24));
            }}
            className="h-full overflow-y-auto"
          >
            {/* The room for the header is inside: on the scroller it would push the titles that stick. */}
            <div className="px-4 pb-[30vh] pt-[112px] min-[901px]:px-11">
              <div ref={wallRef} className="mx-auto max-w-[1244px]">
                {snapshot.notes.length === 0 ? <EmptyNotes /> : shown.length === 0 ? (
                  <p className="pt-[12vh] text-center text-foreground-muted">
                    {query ? t("notes:wall.noResults", { query }) : searching ? t("notes:notebook.noMatches") : t("notes:page.emptySource")}
                  </p>
                ) : !book ? (
                  <AllBooksWall books={allBooks} titleOf={titleOf} onOpen={select} searching={searching} {...shared} />
                ) : book === LOOSE_NOTES ? (
                  <PlainWall notes={newestFirst(shown)} sourceKey={null} {...shared} />
                ) : (
                  <BookWall notes={shown} sourceKey={book} folded={folded} onFold={fold} searching={searching} {...shared} />
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
