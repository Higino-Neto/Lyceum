import { useMemo, type ReactNode } from "react";
import { ArrowUp, BookMarked, ChevronRight, FileText, GitMerge, LibraryBig, Loader2, MoveRight, X } from "lucide-react";
import { normalizeText } from "../../../../features/library/model/search";
import type { LinkedBook, LoggedBook } from "../../../../features/reading-log/externalBooks";
import type { ReadingTotals } from "../../../../features/reading-log/useLoggedBooks";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import { compareText, useTranslation } from "../../../../i18n";
import type { BookWithThumbnail, DocumentRecord } from "../../../../types/LibraryTypes";
import { getFileTypeLabel, getTitleWithoutExtension } from "../../utils";
import { GRID_DENSITY, type GridDensity, type LibraryViewMode } from "../BookGrid/gridDensity";
import { useLazyThumbnail } from "../BookGrid/useLazyThumbnail";
import { defaultCoverSrc } from "../../../../features/library/cover/defaultCoverSrc";
import { SearchInput, SortSelect, type SortOption } from "../FilterBar";
import type { LoggedBookActions, LoggedEntry } from "./useLoggedBookActions";

const SORTS: SortOption[] = ["recent_desc", "recent_asc", "title_asc", "title_desc", "author_asc", "pages_desc", "pages_asc"];

interface LoggedBooksViewProps {
  actions: LoggedBookActions;
  search: string;
  onSearchChange: (value: string) => void;
  viewMode: LibraryViewMode;
  gridDensity: GridDensity;
  selectedId: string | null;
  selectedHash: string | null;
  onSelect: (entry: LoggedEntry) => void;
  onSelectFile: (file: DocumentRecord) => void;
  onOpenFile: (file: DocumentRecord) => void;
  /** Back to the root of the library. */
  onLeave: () => void;
}

/**
 * Every book of the reading log, drawn like the rest of the library and split
 * in two: books that are not in it (with the ones that probably are, to join)
 * and books that are.
 */
export default function LoggedBooksView({ actions, search, onSearchChange, viewMode, gridDensity, selectedId, selectedHash, onSelect, onSelectFile, onOpenFile, onLeave }: LoggedBooksViewProps) {
  const { t } = useTranslation();
  const [sort, setSort] = useLocalStorage<SortOption>("library_loggedSort", "recent_desc");
  const { totals } = actions;

  const arrange = useMemo(() => {
    const wanted = normalizeText(search);
    const of = (book: LoggedBook) => totals.get(book.id);
    const direction = sort.endsWith("_desc") ? -1 : 1;
    const compare = (a: LoggedBook, b: LoggedBook) => {
      const byTitle = compareText(a.title, b.title);
      if (sort.startsWith("title")) return direction * byTitle;
      if (sort.startsWith("author")) return compareText(a.author || "\uffff", b.author || "\uffff") || byTitle;
      if (sort.startsWith("pages")) return direction * ((of(a)?.pages ?? 0) - (of(b)?.pages ?? 0)) || byTitle;
      return direction * (of(a)?.last ?? "").localeCompare(of(b)?.last ?? "") || byTitle;
    };
    return <T extends { book: LoggedBook }>(items: T[]): T[] => items
      .filter(({ book }) => !wanted || normalizeText(`${book.title} ${book.author ?? ""}`).includes(wanted))
      .sort((a, b) => compare(a.book, b.book));
  }, [search, sort, totals]);
  const outside = useMemo(() => arrange(actions.external), [actions.external, arrange]);
  const inside = useMemo(() => arrange(actions.linked), [actions.linked, arrange]);
  const suggestions = useMemo(() => arrange(actions.suggestions), [actions.suggestions, arrange]);

  const density = GRID_DENSITY[gridDensity];
  const list = viewMode === "list";
  const listProps = list
    ? { className: "divide-y divide-border overflow-hidden rounded-sm border border-border bg-surface" }
    : { className: "grid", style: { gap: density.gap, gridTemplateColumns: `repeat(auto-fill, minmax(${density.minWidth}px, 1fr))` } };

  return (
    <>
      <section className="mb-3 flex flex-shrink-0 flex-wrap items-center gap-2 sm:mb-4">
        <SearchInput value={search} onChange={onSearchChange} placeholder={t("library:external.search")} />
        <SortSelect value={sort} onChange={setSort} offered={SORTS} />
      </section>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <nav aria-label={t("library:folderTree.path")} className="mb-3 flex min-w-0 items-center gap-0.5 text-xs">
          <button type="button" onClick={onLeave} title={t("library:folderTree.upOneLevel")} aria-label={t("library:folderTree.upOneLevel")} className="mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground">
            <ArrowUp size={14} />
          </button>
          <button type="button" onClick={onLeave} className="cursor-pointer rounded-sm px-1.5 py-1 text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground">{t("library:folders.root")}</button>
          <ChevronRight size={12} className="mx-0.5 shrink-0 text-foreground-subtle" aria-hidden />
          <span aria-current="page" className="truncate px-1.5 py-1 font-medium text-foreground">{t("library:external.title")}</span>
        </nav>

        {actions.isLoading ? (
          <div className="grid h-40 place-items-center text-foreground-subtle"><Loader2 size={20} className="animate-spin" /></div>
        ) : outside.length + inside.length === 0 ? (
          <p className="py-16 text-center text-sm text-foreground-subtle">{t("library:list.noResults")}</p>
        ) : (
          <div className="space-y-6 pb-4">
            {suggestions.length > 0 && (
              <Section icon={<GitMerge size={14} />} title={t("library:external.suggestions")} count={suggestions.length}>
                <ul className="divide-y divide-border overflow-hidden rounded-sm border border-border bg-surface">
                  {suggestions.map((entry) => (
                    <SuggestionRow key={entry.book.id} entry={entry} totals={totals.get(entry.book.id)} actions={actions} />
                  ))}
                </ul>
              </Section>
            )}
            {outside.length > 0 && (
              <Section icon={<BookMarked size={14} />} title={t("library:external.outside")} count={outside.length}>
                <ul {...listProps}>
                  {outside.map((entry) => (
                    <LoggedBookItem key={entry.book.id} list={list} book={entry.book} cover={entry.book.thumbnail_url ?? defaultCoverSrc(entry.book)} totals={totals.get(entry.book.id)} selected={selectedId === entry.book.id} onClick={() => onSelect(entry)} />
                  ))}
                </ul>
              </Section>
            )}
            {inside.length > 0 && (
              <Section icon={<LibraryBig size={14} />} title={t("library:external.inside")} count={inside.length}>
                <ul {...listProps}>
                  {inside.map((item) => (
                    <LinkedBookItem key={item.book.id} list={list} item={item} totals={totals.get(item.book.id)} selected={selectedHash === item.file.fileHash} onClick={() => onSelectFile(item.file)} onOpen={() => onOpenFile(item.file)} />
                  ))}
                </ul>
              </Section>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function Section({ icon, title, count, children }: { icon: ReactNode; title: string; count: number; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-foreground-subtle">
        {icon}
        {title}
        <span className="rounded-sm bg-surface-muted px-1.5 py-0.5 tabular-nums">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function SuggestionRow({ entry, totals, actions }: { entry: LoggedEntry; totals: ReadingTotals | undefined; actions: LoggedBookActions }) {
  const { t } = useTranslation();
  const match = entry.match!;
  const cover = useLazyThumbnail(match as unknown as BookWithThumbnail);
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-foreground">{entry.book.title}</p>
        <p className="text-[11px] tabular-nums text-foreground-subtle">{t("library:external.logged", { count: totals?.pages ?? 0 })}</p>
      </div>
      <MoveRight size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Cover src={cover} className="h-10 w-7" iconSize={12} />
        <div className="min-w-0">
          <p className="truncate text-xs text-foreground">{getTitleWithoutExtension(match.title, match.fileType)}</p>
          <p className="truncate text-[11px] uppercase text-foreground-subtle">{getFileTypeLabel(match.fileType, match.filePath)}</p>
        </div>
      </div>
      <button type="button" disabled={actions.busyId !== null} onClick={() => actions.askMerge(entry, match)} className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
        <GitMerge size={14} aria-hidden />
        {t("library:external.merge")}
      </button>
      <button type="button" onClick={() => actions.dismiss(entry)} title={t("library:external.notSame")} aria-label={`${t("library:external.notSame")}: ${entry.book.title}`} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground">
        <X size={14} />
      </button>
    </li>
  );
}

function Cover({ src, className, iconSize }: { src: string | undefined; className: string; iconSize: number }) {
  return (
    <span className={`block shrink-0 overflow-hidden rounded-sm border border-border bg-surface ${className}`}>
      {src
        ? <img src={src} alt="" loading="lazy" className="h-full w-full object-contain" />
        : <span className="grid h-full place-items-center text-foreground-subtle"><FileText size={iconSize} aria-hidden /></span>}
    </span>
  );
}

function LinkedBookItem({ item: { book, file }, ...props }: { item: LinkedBook<DocumentRecord>; list: boolean; totals: ReadingTotals | undefined; selected: boolean; onClick: () => void; onOpen: () => void }) {
  const thumbnail = useLazyThumbnail(file as unknown as BookWithThumbnail);
  return <LoggedBookItem {...props} book={{ ...book, total_pages: book.total_pages || file.numPages || null }} cover={file.thumbnailPath ? thumbnail : book.thumbnail_url ?? thumbnail} format={getFileTypeLabel(file.fileType, file.filePath)} />;
}

/** One logged book, with the measures of the library's card or row. */
function LoggedBookItem({ list, book, cover, format, totals, selected, onClick, onOpen }: {
  list: boolean;
  book: LoggedBook;
  cover: string | undefined;
  /** File format; only books in the library have one. */
  format?: string;
  totals: ReadingTotals | undefined;
  selected: boolean;
  onClick: () => void;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const pages = totals?.pages ?? 0;
  const progress = t("library:units.pagesAbbrev", { count: pages }) + (book.total_pages ? ` / ${book.total_pages}` : "");
  const chip = format && <span className="shrink-0 rounded-sm bg-surface-muted px-1.5 py-0.5 text-[11px] uppercase text-foreground">{format}</span>;

  if (list) {
    return (
      <li>
        <button type="button" onClick={onClick} onDoubleClick={onOpen} aria-pressed={selected} className={`flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left hover:bg-surface-muted ${selected ? "bg-surface-muted" : ""}`}>
          <Cover src={cover} className="h-12 w-8" iconSize={14} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs text-foreground">{book.title}</span>
            <span className="block truncate text-xs text-foreground-subtle">{book.author}</span>
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-foreground-subtle">{progress}</span>
          {chip}
        </button>
      </li>
    );
  }
  return (
    <li>
      <button type="button" onClick={onClick} onDoubleClick={onOpen} aria-pressed={selected} className={`flex h-full w-full cursor-pointer flex-col gap-3 rounded-sm p-2 text-left transition-colors ${selected ? "bg-surface-muted" : "bg-surface hover:bg-surface-muted/60"}`}>
        <Cover src={cover} className="aspect-[2/3] w-full" iconSize={28} />
        <span className="flex h-[72px] w-full flex-col">
          <span className="line-clamp-2 text-xs leading-4 text-foreground">{book.title}</span>
          <span className="mt-1 truncate text-xs text-foreground-subtle">{book.author}</span>
          <span className="mt-auto flex min-w-0 items-end justify-between gap-2 pt-2 text-[11px] tabular-nums text-foreground-subtle">
            <span className="min-w-0 truncate">{progress}</span>
            {chip}
          </span>
        </span>
      </button>
    </li>
  );
}
