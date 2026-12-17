import { mergeBooks, updateBook } from "../../api/database";
import type { LibraryFile, LoggedBook } from "./externalBooks";

/**
 * Says that a logged book is this library file: its readings now count for the
 * file. When the file already belongs to another logged book, the readings move
 * there; a format group made on this computer takes the logged book's id.
 */
export async function linkExternalBook(book: LoggedBook, file: LibraryFile, loggedBooks: LoggedBook[]): Promise<void> {
  const existing = file.bookId ? loggedBooks.find((item) => item.id === file.bookId && item.id !== book.id) : undefined;
  if (existing) {
    const missing = {
      ...(!existing.total_pages && book.total_pages ? { total_pages: book.total_pages } : {}),
      ...(!existing.thumbnail_url && book.thumbnail_url ? { thumbnail_url: book.thumbnail_url } : {}),
    };
    if (Object.keys(missing).length) await updateBook(existing.id, missing);
    await mergeBooks(book.id, existing.id);
    return;
  }
  const hashes = file.bookId
    ? (await window.api.getDocumentsByBookId(file.bookId) as LibraryFile[]).map((item) => item.fileHash)
    : [file.fileHash];
  for (const fileHash of hashes) await window.api.updateBookId(fileHash, book.id);
}
