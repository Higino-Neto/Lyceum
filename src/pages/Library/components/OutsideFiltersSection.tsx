import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { EyeOff, MonitorSmartphone } from "lucide-react";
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
  /** The books shown here, for what acts on them outside. */
  onBooks: (books: BookWithThumbnail[]) => void;
}

function Group({ icon, title, books, children }: { icon: ReactNode; title: string; books: BookWithThumbnail[]; children: ReactNode }) {
  if (books.length === 0) return null;
  return (
    <section className="mt-6 border-t border-border px-1 pb-4 pt-4" aria-label={title}>
      <h2 className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-foreground-subtle">
        {icon}
        {title}
        <span className="tabular-nums">{books.length}</span>
      </h2>
      {children}
    </section>
  );
}

const NONE: BookWithThumbnail[] = [];

/**
 * Search results the current tags, folder, format or section leave out. Shown
 * under the normal results so a hidden book is never mistaken for a missing one,
 * and followed by the ones found on the devices plugged in.
 */
export default function OutsideFiltersSection({ search, sort, shown, showBooks, onBooks }: OutsideFiltersSectionProps) {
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

  const { data: onDevices = NONE } = useQuery({
    queryKey: ["books", "devices", search, sort],
    queryFn: async () => (await window.api.listUsbBooks({ search, sort, limit: LIMIT })).items as BookWithThumbnail[],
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

  useEffect(() => {
    onBooks([...books, ...onDevices]);
    return () => onBooks(NONE);
  }, [books, onBooks, onDevices]);

  return (
    <>
      <Group icon={<EyeOff size={14} aria-hidden />} title={t("library:list.outsideFilters")} books={books}>{showBooks(books)}</Group>
      <Group icon={<MonitorSmartphone size={14} aria-hidden />} title={t("library:sections.devices")} books={onDevices}>{showBooks(onDevices)}</Group>
    </>
  );
}
