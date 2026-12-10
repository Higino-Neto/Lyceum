import type { MobileBook } from "../types";

/** Reading progress 0..1 for any format. */
export function bookProgress(book: MobileBook) {
  if (book.fileType === "pdf" && book.totalPages > 1) return Math.min(1, book.currentPage / book.totalPages);
  return Math.min(1, (book.progressPercent ?? book.textScrollPercent ?? 0) / 100);
}
