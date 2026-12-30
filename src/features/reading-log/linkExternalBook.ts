import type { LibraryFile, LoggedBook } from "./externalBooks";

/** Says that a logged book is this library file: its readings now count for the book of the file, with the ones it had. */
export async function linkExternalBook(book: LoggedBook, file: LibraryFile): Promise<void> {
  await window.api.linkReadingLog(file.fileHash, book.id);
}
