import { DEFAULT_PAGE_LOOK, normalizePageLook, type PageLook } from "../../../../core/page-reader/look";

const LOOK_KEY = "lyceum:page-reader:look";
const BOOK_PREFIX = "lyceum:page-reader:book:";

const PASSAGES_PREFIX = "lyceum:page-reader:passages:";

/** Where a book was left. Kept apart from the EPUB reader's own progress. */
export interface BookPlace {
  /** Null: never opened as pages. */
  place: string | null;
  /** Zoom of the sheet; absent until the book was opened once. */
  scale?: number;
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: the look and the place last until the book is closed.
  }
}

/** One look for every book: a comfortable size is the reader's, not the book's. */
export function loadPageLook(): PageLook {
  const stored = read(LOOK_KEY);
  return stored ? normalizePageLook(stored) : DEFAULT_PAGE_LOOK;
}

export function savePageLook(look: PageLook): void {
  write(LOOK_KEY, look);
}

export function loadBookPlace(fileHash: string): BookPlace {
  const stored = read(BOOK_PREFIX + fileHash) as Partial<BookPlace> | null;
  return {
    place: typeof stored?.place === "string" ? stored.place : null,
    ...(typeof stored?.scale === "number" && stored.scale > 0 ? { scale: stored.scale } : {}),
  };
}

export function saveBookPlace(fileHash: string, place: BookPlace): void {
  write(BOOK_PREFIX + fileHash, place);
}

/**
 * Places found for passages marked in the EPUB reader, by anchor. Null for one
 * that is not in the text, so it is not looked for each time.
 */
export type FoundPassages = Record<string, string | null>;

export function loadFoundPassages(fileHash: string): FoundPassages {
  const stored = read(PASSAGES_PREFIX + fileHash);
  return typeof stored === "object" && stored !== null ? stored as FoundPassages : {};
}

export function saveFoundPassages(fileHash: string, found: FoundPassages): void {
  write(PASSAGES_PREFIX + fileHash, found);
}
