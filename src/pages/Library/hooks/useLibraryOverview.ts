import { useCallback, useEffect, useState } from "react";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { useLibraryEvents } from "../../../features/library/ui/useLibraryEvents";

interface LibraryOverviewOptions {
  enabled: boolean;
  refreshBooks: () => Promise<unknown>;
  refreshFolders: () => Promise<unknown>;
}

/**
 * Library-wide data beside the current book page: per-folder counts for the
 * tree and "continue reading". `refreshLibraryState` reloads all of it and
 * runs on every library change event from the main process.
 */
export function useLibraryOverview({ enabled, refreshBooks, refreshFolders }: LibraryOverviewOptions) {
  const [folderBookCounts, setFolderBookCounts] = useState<Record<string, number>>({});
  const [recentBooks, setRecentBooks] = useState<BookWithThumbnail[]>([]);

  const loadFolderBookCounts = useCallback(async () => {
    if (!enabled) return;
    try {
      setFolderBookCounts(await window.api.getFolderBookCounts());
    } catch (error) {
      console.error("Error loading folder book counts:", error);
    }
  }, [enabled]);

  const loadRecentBooks = useCallback(async () => {
    if (!enabled) return;
    try {
      const result = await window.api.listBooks({
        section: "all",
        search: "",
        sort: "recent_desc",
        fileType: "all",
        folderPath: null,
        limit: 16,
        offset: 0,
      });
      setRecentBooks(
        result.items
          .filter((book: BookWithThumbnail) => {
            const openedAt = new Date(book.lastOpenedAt).getTime();
            // Adding a book stamps both dates: only a later one means it was opened.
            const opened = book.lastOpenedAt && !Number.isNaN(openedAt) && book.lastOpenedAt !== book.importedAt;
            return opened || book.currentPage > 1;
          })
          .slice(0, 8),
      );
    } catch (error) {
      console.error("Error loading recent books:", error);
      setRecentBooks([]);
    }
  }, [enabled]);

  const refreshLibraryState = useCallback(async () => {
    await Promise.all([refreshBooks(), loadFolderBookCounts(), refreshFolders(), loadRecentBooks()]);
  }, [loadFolderBookCounts, loadRecentBooks, refreshBooks, refreshFolders]);

  useLibraryEvents({ enabled, refresh: refreshLibraryState });

  useEffect(() => {
    void refreshLibraryState();
  }, [refreshLibraryState]);

  return { folderBookCounts, recentBooks, refreshLibraryState };
}
