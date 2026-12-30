import { authorsCompatible, normalizeDuplicateTitle, normalizeIsbn, titleSimilarity } from "../library/model/duplicates";
import { getTitleWithoutExtension } from "../library/model/folders";

/** A book of the reading log (stored with the account, not a file). */
export interface LoggedBook {
  id: string;
  title: string;
  author?: string | null;
  isbn?: string | null;
  thumbnail_url?: string | null;
  total_pages?: number | null;
  category_id?: string | null;
}

/** The parts of a library file this module needs. */
export interface LibraryFile {
  fileHash: string;
  title: string;
  author?: string | null;
  isbn?: string | null;
  fileType?: string | null;
  logIds?: readonly string[];
  numPages?: number | null;
  thumbnailPath?: string | null;
}

export interface ExternalBook<F extends LibraryFile = LibraryFile> {
  book: LoggedBook;
  /** A library file that looks like the same book; only a suggestion. */
  match: F | null;
}

export function isSameBook(book: LoggedBook, file: LibraryFile): boolean {
  return Boolean(file.logIds?.includes(book.id)) || sameBook(book, normalizeDuplicateTitle(book.title), file);
}

function sameBook(book: LoggedBook, title: string, file: LibraryFile): boolean {
  const bookIsbn = normalizeIsbn(book.isbn);
  const fileIsbn = normalizeIsbn(file.isbn);
  if (bookIsbn && fileIsbn) return bookIsbn === fileIsbn;
  return title.length >= 2
    && title === normalizeDuplicateTitle(file.title, file.fileType)
    && authorsCompatible(book.author, file.author);
}

const SIMILAR_TITLE = 0.86;
const MIN_SIMILAR_LENGTH = 6;

/** Every word of the title, with what `normalizeDuplicateTitle` cuts off (file names often start with the author). */
const fullTitle = (file: LibraryFile) =>
  normalizeDuplicateTitle(getTitleWithoutExtension(file.title, file.fileType ?? undefined).replace(/[-–—:()[\]{}]/g, " "));
const numbers = (title: string) => (title.match(/\d+/g) ?? []).join(" ");

/**
 * How much a file's title looks like the logged one (0 = no). Volumes and
 * editions differ only by a number, so the numbers must be the same.
 */
function likeness(title: string, short: string, full: string): number {
  if (title.length < MIN_SIMILAR_LENGTH) return 0;
  const similarity = titleSimilarity(title, short);
  if (similarity >= SIMILAR_TITLE && numbers(title) === numbers(short)) return similarity;
  // A one-word title sits inside too many others to mean anything.
  return title.includes(" ") && ` ${full} `.includes(` ${title} `) && numbers(title) === numbers(full) ? SIMILAR_TITLE : 0;
}

/**
 * Logged books that no library file is linked to, each with the library file it
 * probably is: the same book first, then one with a very similar title. The
 * reader confirms before anything is joined.
 */
export function externalBooks<F extends LibraryFile>(books: LoggedBook[], files: F[]): ExternalBook<F>[] {
  const linked = new Set(files.flatMap((file) => file.logIds ?? []));
  const entries = files.map((file) => ({ file, short: normalizeDuplicateTitle(file.title, file.fileType), full: fullTitle(file) }));
  const byWord = new Map<string, Set<(typeof entries)[number]>>();
  for (const entry of entries) {
    for (const word of `${entry.short} ${entry.full}`.split(" ")) {
      const set = byWord.get(word) ?? new Set();
      byWord.set(word, set.add(entry));
    }
  }
  const byIsbn = new Map<string, F>();
  for (const file of files) {
    const isbn = normalizeIsbn(file.isbn);
    if (isbn && !byIsbn.has(isbn)) byIsbn.set(isbn, file);
  }

  const findMatch = (book: LoggedBook): F | null => {
    const isbn = normalizeIsbn(book.isbn);
    const sameIsbn = isbn && byIsbn.get(isbn);
    if (sameIsbn) return sameIsbn;
    const title = normalizeDuplicateTitle(book.title);
    // Files that share a word with the title; the rest cannot be similar enough.
    const candidates = new Set(title.split(" ").flatMap((word) => [...(byWord.get(word) ?? [])]));
    let best: F | null = null;
    let bestScore = 0;
    for (const { file, short, full } of candidates) {
      if (sameBook(book, title, file)) return file;
      if (isbn && normalizeIsbn(file.isbn)) continue;
      if (!authorsCompatible(book.author, file.author)) continue;
      const score = likeness(title, short, full);
      if (score > bestScore) { best = file; bestScore = score; }
    }
    return best;
  };
  return books.filter((book) => !linked.has(book.id)).map((book) => ({ book, match: findMatch(book) }));
}

export interface LinkedBook<F extends LibraryFile = LibraryFile> {
  book: LoggedBook;
  file: F;
}

/** Logged books that belong to a library file. */
export function linkedBooks<F extends LibraryFile>(books: LoggedBook[], files: F[]): LinkedBook<F>[] {
  const byBookId = new Map<string, F>();
  for (const file of files) for (const id of file.logIds ?? []) if (!byBookId.has(id)) byBookId.set(id, file);
  return books.flatMap((book) => {
    const file = byBookId.get(book.id);
    return file ? [{ book, file }] : [];
  });
}
