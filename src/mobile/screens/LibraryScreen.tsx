import { BookOpen, CheckCheck, CheckCircle2, FolderInput, Info, LayoutGrid, List, MoreVertical, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { searchBooks } from "../library/librarySearch";
import type { MobileBook } from "../types";
import { BookCover } from "../ui/BookCover";
import { Chip, EmptyState, Fab, IconButton, ProgressBar, SearchBar, TopAppBar } from "../ui/components";
import { haptic } from "../ui/haptics";
import { bookProgress } from "./HomeScreen";
import { AddBooksSheet } from "./library/AddBooksSheet";
import { BookDetailsSheet } from "./library/BookDetailsSheet";
import { FilterSheet, type LibraryFilters } from "./library/FilterSheet";
import { MoveToFolderSheet } from "./library/MoveToFolderSheet";

type Shelf = "all" | "reading" | "want" | "finished" | "favorites";

let remembered: { shelf: Shelf; query: string; view: "grid" | "list"; filters: LibraryFilters; scrollY: number } = {
  shelf: "all",
  query: "",
  view: "grid",
  filters: { format: "all", sort: "recent" },
  scrollY: 0,
};

function isReading(book: MobileBook) {
  return book.readingStatus === "reading" || (Boolean(book.lastOpenedAt) && book.readingStatus !== "finished" && book.readingStatus !== "abandoned");
}

export function filterBooks(books: MobileBook[], shelf: Shelf, filters: LibraryFilters, query: string) {
  let result = books.filter((book) => {
    if (shelf === "reading" && !isReading(book)) return false;
    if (shelf === "want" && (book.readingStatus ?? "want") !== "want") return false;
    if (shelf === "finished" && book.readingStatus !== "finished") return false;
    if (shelf === "favorites" && !book.isFavorite) return false;
    if (filters.format !== "all" && book.fileType !== filters.format) return false;
    if (filters.folderId && book.folderId !== filters.folderId) return false;
    if (filters.sourceFolderId && book.sourceFolderId !== filters.sourceFolderId) return false;
    return true;
  });
  if (query.trim()) return searchBooks(result, query);
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  result = [...result];
  switch (filters.sort) {
    case "title": result.sort((a, b) => collator.compare(a.title, b.title)); break;
    case "added": result.sort((a, b) => b.importedAt.localeCompare(a.importedAt)); break;
    case "progress": result.sort((a, b) => bookProgress(b) - bookProgress(a)); break;
    default: result.sort((a, b) => String(b.lastOpenedAt ?? b.importedAt).localeCompare(String(a.lastOpenedAt ?? a.importedAt)));
  }
  return result;
}

const GridItem = memo(function GridItem({ book, selected, selecting, onPress, onLongPress }: { book: MobileBook; selected: boolean; selecting: boolean; onPress: (book: MobileBook) => void; onLongPress: (book: MobileBook) => void }) {
  const progress = bookProgress(book);
  return (
    <button
      type="button"
      className="m-pressable block w-full select-none text-left [-webkit-touch-callout:none]"
      onClick={() => onPress(book)}
      onContextMenu={(event) => { event.preventDefault(); onLongPress(book); }}
      data-testid="book-item"
      data-title={book.title}
      aria-pressed={selecting ? selected : undefined}
    >
      <div className={`relative rounded-[10px] ${selected ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}>
        <BookCover book={book} />
        {progress > 0 && progress < 1 && <div className="absolute inset-x-1.5 bottom-1.5"><ProgressBar value={progress} /></div>}
        {book.readingStatus === "finished" && <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-primary text-primary-foreground"><CheckCheck size={14} /></span>}
        {selecting && <span className={`absolute left-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-white/80 bg-black/30"}`}>{selected && <CheckCircle2 size={14} />}</span>}
      </div>
      <p className="mt-2 line-clamp-2 text-[13px] font-medium leading-[17px]">{book.title}</p>
      {book.author && <p className="truncate text-[12px] leading-4 text-foreground-subtle">{book.author}</p>}
    </button>
  );
});

const ListRow = memo(function ListRow({ book, selected, selecting, onPress, onLongPress, onMore }: { book: MobileBook; selected: boolean; selecting: boolean; onPress: (book: MobileBook) => void; onLongPress: (book: MobileBook) => void; onMore: (book: MobileBook) => void }) {
  const progress = bookProgress(book);
  return (
    <div className={`flex h-[84px] items-center gap-3 ${selected ? "bg-primary-muted" : ""}`}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left [-webkit-touch-callout:none]" onClick={() => onPress(book)} onContextMenu={(event) => { event.preventDefault(); onLongPress(book); }} data-testid="book-item" data-title={book.title} aria-pressed={selecting ? selected : undefined}>
        <BookCover book={book} className="w-[48px] flex-none !rounded-md" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{book.title}</span>
          <span className="block truncate text-[13px] text-foreground-subtle">{[book.author, book.fileType.toUpperCase()].filter(Boolean).join(" · ")}</span>
          {progress > 0 && <span className="mt-2 flex items-center gap-2"><span className="flex-1"><ProgressBar value={progress} /></span><span className="m-num text-[11px] text-foreground-subtle">{Math.round(progress * 100)}%</span></span>}
        </span>
      </button>
      {!selecting && <IconButton icon={MoreVertical} label={book.title} onClick={() => onMore(book)} size={20} />}
    </div>
  );
});

/** Renders only the rows near the viewport (window scrolling, row height known). */
function useWindowedRows(count: number, rowHeight: number, listRef: React.RefObject<HTMLDivElement>) {
  const [range, setRange] = useState({ start: 0, end: Math.min(count, 12) });
  useLayoutEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = (listRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      const viewport = window.innerHeight;
      const first = Math.max(0, Math.floor((window.scrollY - top) / rowHeight) - 3);
      const last = Math.min(count, Math.ceil((window.scrollY - top + viewport) / rowHeight) + 3);
      setRange((current) => (current.start === first && current.end === last ? current : { start: first, end: last }));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [count, listRef, rowHeight]);
  return range;
}

export default function LibraryScreen() {
  const { t } = useTranslation();
  const { state, openBook, updateBook, removeBooks } = useMobileApp();
  const [shelf, setShelf] = useState<Shelf>(remembered.shelf);
  const [query, setQuery] = useState(remembered.query);
  const [view, setView] = useState<"grid" | "list">(remembered.view);
  const [filters, setFilters] = useState<LibraryFilters>(remembered.filters);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<null | "add" | "filters" | "move">(null);
  const [details, setDetails] = useState<MobileBook | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth);
  const selecting = selected.size > 0;

  useEffect(() => {
    remembered = { ...remembered, shelf, query, view, filters };
  }, [filters, query, shelf, view]);
  useEffect(() => {
    window.scrollTo(0, remembered.scrollY);
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => {
      remembered.scrollY = window.scrollY;
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const books = useMemo(() => filterBooks(state.books, shelf, filters, query), [filters, query, shelf, state.books]);
  const columns = width >= 600 ? 5 : width >= 420 ? 4 : 3;
  const cellWidth = (Math.min(width, 900) - 32 - (columns - 1) * 12) / columns;
  const rowHeight = view === "grid" ? Math.round(cellWidth * 1.5 + 64) : 84;
  const rowCount = view === "grid" ? Math.ceil(books.length / columns) : books.length;
  const range = useWindowedRows(rowCount, rowHeight, listRef);
  const activeFilters = (filters.format !== "all" ? 1 : 0) + (filters.folderId ? 1 : 0) + (filters.sourceFolderId ? 1 : 0);

  const press = useCallback((book: MobileBook) => {
    if (selected.size) {
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(book.id)) next.delete(book.id); else next.add(book.id);
        return next;
      });
      haptic("selection");
      return;
    }
    openBook(book.id);
  }, [openBook, selected.size]);
  const longPress = useCallback((book: MobileBook) => {
    haptic("medium");
    setSelected((current) => new Set(current).add(book.id));
  }, []);

  const selectedBooks = state.books.filter((book) => selected.has(book.id));
  const shelves: Array<{ id: Shelf; label: string }> = [
    { id: "all", label: t("mobile:m3.library.shelves.all") },
    { id: "reading", label: t("mobile:m3.library.shelves.reading") },
    { id: "want", label: t("mobile:m3.library.shelves.want") },
    { id: "finished", label: t("mobile:m3.library.shelves.finished") },
    { id: "favorites", label: t("mobile:m3.library.shelves.favorites") },
  ];

  const rows = [];
  for (let row = range.start; row < range.end; row += 1) {
    if (view === "grid") {
      const items = books.slice(row * columns, row * columns + columns);
      rows.push(
        <div key={row} className="absolute inset-x-0 grid gap-3" style={{ top: row * rowHeight, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {items.map((book) => <GridItem key={book.id} book={book} selected={selected.has(book.id)} selecting={selecting} onPress={press} onLongPress={longPress} />)}
        </div>,
      );
    } else {
      const book = books[row];
      if (book) rows.push(<div key={book.id} className="absolute inset-x-0" style={{ top: row * rowHeight }}><ListRow book={book} selected={selected.has(book.id)} selecting={selecting} onPress={press} onLongPress={longPress} onMore={setDetails} /></div>);
    }
  }

  return (
    <div data-testid="library-ready">
      {selecting ? (
        <header className="m-appbar" data-scrolled="true">
          <IconButton className="m-appbar-back" icon={X} label={t("mobile:m3.actions.cancel")} onClick={() => setSelected(new Set())} />
          <h1 className="m-appbar-title m-title">{t("mobile:m3.library.selected", { count: selected.size })}</h1>
          {selected.size === 1 && <IconButton icon={Info} label={t("mobile:m3.library.details")} onClick={() => { setDetails(selectedBooks[0] ?? null); setSelected(new Set()); }} />}
          <IconButton icon={CheckCheck} label={t("mobile:m3.library.markFinished")} onClick={() => { for (const book of selectedBooks) updateBook(book.id, { readingStatus: "finished" }); setSelected(new Set()); }} />
          <IconButton icon={FolderInput} label={t("mobile:m3.library.move")} onClick={() => setSheet("move")} />
          <IconButton icon={Trash2} label={t("mobile:m3.actions.delete")} onClick={async () => { await removeBooks([...selected]); setSelected(new Set()); }} />
        </header>
      ) : (
        <TopAppBar
          large
          title={t("mobile:m3.library.title")}
          actions={<>
            <IconButton icon={view === "grid" ? List : LayoutGrid} label={view === "grid" ? t("mobile:m3.library.listView") : t("mobile:m3.library.gridView")} onClick={() => setView(view === "grid" ? "list" : "grid")} />
            <span className="relative">
              <IconButton icon={SlidersHorizontal} label={t("mobile:m3.library.filters")} onClick={() => setSheet("filters")} />
              {activeFilters > 0 && <span className="pointer-events-none absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-primary" />}
            </span>
          </>}
        />
      )}
      <div className="m-screen">
        <SearchBar value={query} onChange={setQuery} placeholder={t("mobile:m3.library.search")} clearLabel={t("mobile:m3.actions.clear")} testId="library-search" />
        <div className="m-chips mt-3">
          {shelves.map((item) => <Chip key={item.id} selected={shelf === item.id} onClick={() => setShelf(item.id)}>{item.label}</Chip>)}
        </div>
        <p className="m-caption m-num mb-3 mt-3">{t("mobile:m3.library.count", { count: books.length })}</p>
        {books.length === 0 ? (
          state.books.length === 0
            ? <EmptyState icon={BookOpen} title={t("mobile:m3.library.emptyTitle")} body={t("mobile:m3.library.emptyBody")} />
            : <EmptyState icon={BookOpen} title={t("mobile:m3.library.noResults")} body={t("mobile:m3.library.noResultsBody")} />
        ) : (
          <div ref={listRef} className="relative" style={{ height: rowCount * rowHeight }}>{rows}</div>
        )}
      </div>
      {!selecting && <Fab icon={Plus} label={t("mobile:m3.library.add")} extended onClick={() => setSheet("add")} testId="library-add" />}
      <AddBooksSheet open={sheet === "add"} onClose={() => setSheet(null)} />
      <FilterSheet open={sheet === "filters"} onClose={() => setSheet(null)} filters={filters} onChange={setFilters} folders={state.folders} sources={state.sourceFolders} />
      <MoveToFolderSheet open={sheet === "move"} onClose={() => { setSheet(null); setSelected(new Set()); }} bookIds={[...selected]} />
      {details && <BookDetailsSheet book={state.books.find((book) => book.id === details.id) ?? details} onClose={() => setDetails(null)} />}
    </div>
  );
}
