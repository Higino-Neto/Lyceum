import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { deviceMatches } from "../../../features/library/model/deviceMatches";
import { isAccountBook } from "../../../features/devices/account/model";
import type { BookWithThumbnail, DocumentRecord } from "../../../types/LibraryTypes";

export type DevicePlace = "all" | "inside" | "outside";

/** Which books of the devices the library has too, and the choice of seeing only some. */
export function useDeviceShelf({ enabled, books, hasMore, loadingMore, onLoadMore }: {
  enabled: boolean;
  books: BookWithThumbnail[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const [place, setPlace] = useState<DevicePlace>("all");
  const { data: files } = useQuery({
    queryKey: ["books", "library-files"],
    queryFn: async () => ((await window.api?.getDocuments?.()) ?? []) as DocumentRecord[],
    staleTime: 60_000,
    enabled,
  });
  const matches = useMemo(() => (enabled && files ? deviceMatches(books, files) : new Map<string, DocumentRecord>()), [books, enabled, files]);
  const owned = useMemo(() => new Set(matches.keys()), [matches]);
  const shown = useMemo(() => {
    const chosen = !enabled || place === "all" ? books : books.filter((book) => matches.has(book.fileHash) === (place === "inside"));
    // Of a phone only the titles come; a book that is here too has its cover here.
    return chosen.map((book) => {
      const thumbnailPath = isAccountBook(book.fileHash) ? matches.get(book.fileHash)?.thumbnailPath : null;
      return thumbnailPath ? { ...book, thumbnailPath } : book;
    });
  }, [books, enabled, matches, place]);

  // What is filtered here comes in pages: the books of the next ones would never be reached.
  const chosen = enabled && place !== "all";
  useEffect(() => {
    if (chosen && hasMore && !loadingMore) onLoadMore();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, hasMore, loadingMore]);

  return { place, setPlace, matches, owned, shown };
}
