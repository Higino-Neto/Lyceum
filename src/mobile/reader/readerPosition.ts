import { CHARS_PER_PAGE } from "../sessions/sessionTracker";
import type { MobileBook } from "../types";

/** Pages for progress maths in reflowable books (EPUB/TXT have no fixed pages). */
export function estimatedPages(book: Pick<MobileBook, "fileType" | "totalPages" | "fileSize">) {
  if (book.fileType === "pdf") return Math.max(1, book.totalPages);
  if (book.totalPages > 1) return book.totalPages;
  const bytes = book.fileSize ?? 0;
  return Math.max(10, Math.round(book.fileType === "txt" ? bytes / CHARS_PER_PAGE : bytes / 2500));
}

export function readerPosition(book: MobileBook) {
  if (book.fileType === "pdf") return book.currentPage;
  const percent = book.fileType === "txt" ? book.textScrollPercent ?? book.progressPercent ?? 0 : book.progressPercent ?? 0;
  return Math.floor((percent / 100) * estimatedPages(book));
}
