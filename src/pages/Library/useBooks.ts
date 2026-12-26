import { useCallback, useMemo, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  LibraryListResult,
  LibrarySection,
  LibrarySortOption,
} from "../../types/LibraryTypes";
import type { BookFacets } from "../../core/library/catalog";
import { translate } from "../../i18n";

const PAGE_SIZE = 48;

interface UseBooksOptions {
  section: LibrarySection;
  search: string;
  sort: LibrarySortOption;
  fileType: string;
  folderPath: string | null;
  includeSubfolders: boolean;
  readingStatuses?: string[] | null;
  facets?: BookFacets;
}

interface SectionCounts {
  synced: number;
  unsynced: number;
  usb: number;
}

interface UsbBooksApi {
  listUsbBooks: (query: {
    search?: string;
    sort?: LibrarySortOption;
    fileType?: string;
    limit?: number;
    offset?: number;
    countOnly?: boolean;
  }) => Promise<LibraryListResult>;
}

function getUsbApi(): UsbBooksApi {
  return window.api as unknown as UsbBooksApi;
}

function hasLibraryApi(): boolean {
  return !!window.api?.listBooks;
}

async function loadPage(options: UseBooksOptions, offset: number): Promise<LibraryListResult> {
  if (options.section === "usb") {
    return getUsbApi().listUsbBooks({
      search: options.search,
      sort: options.sort,
      fileType: options.fileType,
      limit: PAGE_SIZE,
      offset,
    });
  }

  return window.api.listBooks({
    section: options.section,
    search: options.search,
    sort: options.sort,
    fileType: options.fileType,
    folderPath: options.folderPath,
    includeSubfolders: options.includeSubfolders,
    readingStatuses: options.readingStatuses,
    facets: options.facets,
    limit: PAGE_SIZE,
    offset,
  });
}

async function loadCounts(options: UseBooksOptions): Promise<Omit<SectionCounts, "usb">> {
  const base = {
    search: options.search,
    sort: options.sort,
    fileType: options.fileType,
    folderPath: options.folderPath,
    includeSubfolders: options.includeSubfolders,
    readingStatuses: options.readingStatuses,
    facets: options.facets,
    limit: 1,
    offset: 0,
  };

  const [synced, unsynced] = await Promise.all([
    window.api.listBooks({ ...base, section: "synced" }),
    window.api.listBooks({ ...base, section: "unsynced" }),
  ]);

  return {
    synced: synced.total,
    unsynced: unsynced.total,
  };
}

export default function useBooks(options: UseBooksOptions) {
  const queryClient = useQueryClient();
  const booksQueryKey = useMemo(() => ["books", options] as const, [options]);
  const apiAvailable = hasLibraryApi();

  const booksQuery = useInfiniteQuery({
    queryKey: booksQueryKey,
    queryFn: ({ pageParam }) => loadPage(options, pageParam as number),
    initialPageParam: 0,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.offset + lastPage.limit : undefined,
    // The books on screen wait for the ones of the next letter; those of another folder do not.
    placeholderData: (previous, query) => {
      const before = query?.queryKey[1];
      return before?.section === options.section && before.folderPath === options.folderPath ? previous : undefined;
    },
    enabled: apiAvailable,
  });

  const countsQuery = useQuery({
    queryKey: ["book-counts", options],
    queryFn: () => loadCounts(options),
    staleTime: 30_000,
    enabled: apiAvailable,
  });

  // On its own: a device may take long to answer, and has the same books whatever is searched.
  const usbCountQuery = useQuery({
    queryKey: ["book-counts", "usb"],
    queryFn: () => getUsbApi().listUsbBooks({ limit: 1, offset: 0, countOnly: true }).then((result) => result.total),
    staleTime: 30_000,
    enabled: apiAvailable,
  });

  const categoriesQuery = useQuery({
    queryKey: ["library-categories"],
    queryFn: () => window.api.getCategories(),
    staleTime: 60_000,
    enabled: apiAvailable,
  });

  const books = useMemo(
    () => booksQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [booksQuery.data],
  );

  const total = booksQuery.data?.pages[0]?.total ?? 0;
  /** Still the answer to what was asked before. */
  const outdated = booksQuery.isPlaceholderData;
  const hasMore = !!booksQuery.hasNextPage && !outdated;
  const loading = booksQuery.isLoading;
  const loadingMore = booksQuery.isFetchingNextPage;
  const counts = useMemo(
    () => ({ synced: 0, unsynced: 0, ...countsQuery.data, usb: usbCountQuery.data ?? 0 }),
    [countsQuery.data, usbCountQuery.data],
  );
  const categories = useMemo(
    () => categoriesQuery.data ?? [],
    [categoriesQuery.data],
  );
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  const fetchNextPage = useCallback(() => {
    if (!apiAvailable) return;
    booksQuery.fetchNextPage();
  }, [apiAvailable, booksQuery]);

  const refreshBooks = useCallback(async () => {
    if (!apiAvailable) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: booksQueryKey, exact: true }),
      queryClient.invalidateQueries({ queryKey: ["book-counts"] }),
      queryClient.invalidateQueries({ queryKey: ["library-categories"] }),
      queryClient.invalidateQueries({ queryKey: ["catalog"] }),
      queryClient.invalidateQueries({ queryKey: ["library-overview"] }),
    ]);
  }, [apiAvailable, queryClient, booksQueryKey]);

  const handleSync = async (
    fileHash: string,
    action: "move" | "copy",
    category?: string,
  ) => {
    const result = await window.api.syncDocument(fileHash, action, category);
    if (result.success) {
      toast.success(translate("library:sync.success"));
      await refreshBooks();
    } else {
      toast.error(translate("library:sync.failed", { error: result.error }));
    }
  };

  return {
    books,
    total,
    counts,
    hasMore,
    outdated,
    loading,
    loadingMore,
    categories,
    selectedCategory,
    setSelectedCategory,
    handleSync,
    fetchNextPage,
    refreshBooks,
  };
}
