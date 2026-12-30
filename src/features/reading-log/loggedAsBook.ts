import type { BookWithThumbnail, DocumentRecord } from "../../types/LibraryTypes";
import type { LoggedBook } from "./externalBooks";
import type { ReadingTotals } from "./useLoggedBooks";

const PREFIX = "log:";

/** The logged book behind a card of the library, or null when it is a file. */
export function loggedIdOf(fileHash: string): string | null {
  return fileHash.startsWith(PREFIX) ? fileHash.slice(PREFIX.length) : null;
}
export const loggedHash = (bookId: string) => `${PREFIX}${bookId}`;

/** A logged book drawn, sorted and selected as the ones of the library, with or without a file. */
export function loggedAsBook(book: LoggedBook, totals: ReadingTotals | undefined, index: number, file?: DocumentRecord): BookWithThumbnail {
  const last = totals?.last ? `${totals.last.slice(0, 10)}T12:00:00` : "";
  if (file) return { ...file, lastOpenedAt: last || file.lastOpenedAt };
  const pages = totals?.pages ?? 0;
  const total = book.total_pages ?? 0;
  return {
    // Below every id of a file.
    id: -1 - index,
    fileHash: loggedHash(book.id),
    title: book.title,
    author: book.author ?? null,
    isbn: book.isbn ?? null,
    logIds: [book.id],
    thumbnail: book.thumbnail_url ?? undefined,
    thumbnailPath: null,
    filePath: "",
    fileSize: 0,
    numPages: total,
    currentPage: Math.min(pages, total || pages),
    readingStatus: total > 0 && pages >= total ? "read" : pages > 0 ? "reading" : "unknown",
    createdAt: last,
    lastOpenedAt: last,
    currentZoom: null,
    currentScroll: null,
    annotations: null,
    isSynced: 0,
    category: null,
    isFavorite: 0,
    rating: 0,
    notes: null,
    description: null,
    publisher: null,
    publishDate: null,
    processingStatus: "completed",
  };
}
