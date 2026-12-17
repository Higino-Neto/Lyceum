import { useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { EyeOff } from "lucide-react";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail, LibrarySortOption } from "../../../types/LibraryTypes";
import { buildDisplayBooks, type MergedBookCacheEntry } from "../../../features/library/model/libraryView";
import { READING_STATUS_LABEL_KEYS } from "../../../lib/readingStatus";
import { getBookFiles } from "./BookGrid/bookFiles";
import { getDisplayReadingStatus, getReadingStatusIcon } from "./BookGrid/bookStatus";
import { useLazyThumbnail } from "./BookGrid/useLazyThumbnail";
import { getBookFolderLabel, getFileTypeLabel, getTitleWithoutExtension } from "../utils";

const LIMIT = 60;

interface OutsideFiltersSectionProps {
  search: string;
  sort: LibrarySortOption;
  /** Books already listed above; they are not repeated here. */
  shown: BookWithThumbnail[];
  onSelect: (book: BookWithThumbnail) => void;
  onOpen: (book: BookWithThumbnail) => void;
}

/**
 * Search results the current tags, folder, format or section leave out. Shown
 * under the normal results so a hidden book is never mistaken for a missing one.
 */
export default function OutsideFiltersSection({ search, sort, shown, onSelect, onOpen }: OutsideFiltersSectionProps) {
  const { t } = useTranslation();
  const cacheRef = useRef(new Map<string, MergedBookCacheEntry>());
  const { data } = useQuery({
    // Under "books" so every library refresh also refreshes this list.
    queryKey: ["books", "outside-filters", search, sort],
    queryFn: async () => {
      const query = { search, sort, fileType: "all", folderPath: null, includeSubfolders: true, limit: LIMIT, offset: 0 };
      const [synced, unsynced] = await Promise.all([
        window.api.listBooks({ ...query, section: "synced" }),
        window.api.listBooks({ ...query, section: "unsynced" }),
      ]);
      return [...synced.items, ...unsynced.items];
    },
    enabled: Boolean(search.trim()),
  });

  const books = useMemo(() => {
    const shownHashes = new Set(shown.flatMap(getBookFiles).map((file) => file.fileHash));
    const result = buildDisplayBooks({
      section: "synced",
      books: (data ?? []) as BookWithThumbnail[],
      search,
      fileTypes: [],
      sort,
      previousCache: cacheRef.current,
    });
    cacheRef.current = result.cache;
    return result.books.filter((book) => getBookFiles(book).every((file) => !shownHashes.has(file.fileHash)));
  }, [data, search, shown, sort]);

  if (books.length === 0) return null;
  return (
    <section className="mt-6 border-t border-border px-1 pb-4 pt-4" aria-label={t("library:list.outsideFilters")}>
      <h2 className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-foreground-subtle">
        <EyeOff size={14} aria-hidden />
        {t("library:list.outsideFilters")}
        <span className="tabular-nums">{books.length}</span>
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-2">
        {books.map((book) => (
          <OutsideBook key={book.fileHash} book={book} onSelect={() => onSelect(book)} onOpen={() => onOpen(book)} />
        ))}
      </div>
    </section>
  );
}

function OutsideBook({ book, onSelect, onOpen }: { book: BookWithThumbnail; onSelect: () => void; onOpen: () => void }) {
  const { t } = useTranslation();
  const { thumbnail, thumbnailRef } = useLazyThumbnail(book);
  const status = getDisplayReadingStatus(book);
  const icon = getReadingStatusIcon(status);
  return (
    <button
      type="button"
      onClick={onSelect}
      onDoubleClick={onOpen}
      className="flex min-w-0 items-center gap-3 rounded-sm border border-border bg-surface p-2 text-left transition-colors hover:border-border-strong hover:bg-surface-muted"
    >
      <div ref={thumbnailRef} className="flex h-16 w-11 flex-shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border bg-background">
        {thumbnail ? (
          <img src={thumbnail} alt="" className="h-full w-full object-contain" />
        ) : (
          <span className="text-[9px] font-medium text-foreground-subtle">{getFileTypeLabel(book.fileType, book.filePath)}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-xs leading-4 text-foreground">{getTitleWithoutExtension(book.title, book.fileType)}</p>
        <p className="mt-0.5 truncate text-[11px] text-foreground-subtle">{getBookFolderLabel(book.filePath)}</p>
        {icon && (
          <p className="mt-1 flex items-center gap-1 text-[11px] text-foreground-muted">
            <icon.Icon size={12} className={icon.color} aria-hidden />
            {t(READING_STATUS_LABEL_KEYS[status])}
          </p>
        )}
      </div>
    </button>
  );
}
