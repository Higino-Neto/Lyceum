import { useMemo, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { EyeOff } from "lucide-react";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail, LibrarySortOption } from "../../../types/LibraryTypes";
import { buildDisplayBooks, type MergedBookCacheEntry } from "../../../features/library/model/libraryView";
import { getBookFiles } from "./BookGrid/bookFiles";

const LIMIT = 60;

interface OutsideFiltersSectionProps {
  search: string;
  sort: LibrarySortOption;
  /** Books already listed above; they are not repeated here. */
  shown: BookWithThumbnail[];
  /** Shows them the way the library shows its books. */
  showBooks: (books: BookWithThumbnail[]) => ReactNode;
}

/**
 * Search results the current tags, folder, format or section leave out. Shown
 * under the normal results so a hidden book is never mistaken for a missing one.
 */
export default function OutsideFiltersSection({ search, sort, shown, showBooks }: OutsideFiltersSectionProps) {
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
      {showBooks(books)}
    </section>
  );
}
