import type { MobileBook } from "../types";
import type { LibraryFilters } from "../screens/library/FilterSheet";
import { bookProgress } from "./bookProgress";
import { searchBooks } from "./librarySearch";

export type Shelf = "all" | "reading" | "want" | "finished" | "favorites";

function isReading(book: MobileBook) {
  return book.readingStatus === "reading" || (Boolean(book.lastOpenedAt) && book.readingStatus !== "finished" && book.readingStatus !== "abandoned");
}

export function filterBooks(books: MobileBook[], shelf: Shelf, filters: LibraryFilters, query: string) {
  let result = books.filter((book) => {
    if (shelf === "reading" && !isReading(book)) return false;
    if (shelf === "want" && (book.readingStatus ?? "want") !== "want") return false;
    if (shelf === "finished" && book.readingStatus !== "finished") return false;
    if (shelf === "favorites" && !book.isFavorite) return false;
    if (filters.format !== "all" && book.fileType !== filters.format) return false;
    if (filters.folderId && book.folderId !== filters.folderId) return false;
    if (filters.sourceFolderId && book.sourceFolderId !== filters.sourceFolderId) return false;
    return true;
  });
  if (query.trim()) return searchBooks(result, query);
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  result = [...result];
  switch (filters.sort) {
    case "title": result.sort((a, b) => collator.compare(a.title, b.title)); break;
    case "added": result.sort((a, b) => b.importedAt.localeCompare(a.importedAt)); break;
    case "progress": result.sort((a, b) => bookProgress(b) - bookProgress(a)); break;
    default: result.sort((a, b) => String(b.lastOpenedAt ?? b.importedAt).localeCompare(String(a.lastOpenedAt ?? a.importedAt)));
  }
  return result;
}
