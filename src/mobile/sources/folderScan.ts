import type { MobileBook } from "../types";

export interface ScannedFile {
  path: string;
  name: string;
  size: number;
  modifiedAt: number;
}

export interface FolderDiff {
  /** Files not in the library yet. */
  added: ScannedFile[];
  /** Same path, different size or date: metadata and cover are refreshed. */
  changed: Array<{ book: MobileBook; file: ScannedFile }>;
  /** A known book found at a new path (same name and size). */
  moved: Array<{ book: MobileBook; file: ScannedFile }>;
  /** Known books whose file disappeared (marked missing, never deleted). */
  missing: MobileBook[];
  /** Books that were missing and are back. */
  restored: Array<{ book: MobileBook; file: ScannedFile }>;
}

function fileNameOf(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Incremental rescan of a folder read by path: compares what is on disk with
 * the books that came from it. Nothing is ever removed from the library; a
 * vanished file only marks its book as missing.
 */
export function diffFolder(books: MobileBook[], files: ScannedFile[], sourceFolderId: string): FolderDiff {
  const fromSource = books.filter((book) => book.sourceFolderId === sourceFolderId && book.sourceUri);
  const byPath = new Map(fromSource.map((book) => [book.sourceUri as string, book]));
  const seenPaths = new Set<string>();
  const diff: FolderDiff = { added: [], changed: [], moved: [], missing: [], restored: [] };
  const unmatched: ScannedFile[] = [];

  for (const file of files) {
    seenPaths.add(file.path);
    const book = byPath.get(file.path);
    if (!book) {
      unmatched.push(file);
      continue;
    }
    if (book.missing) diff.restored.push({ book, file });
    else if ((book.fileSize && book.fileSize !== file.size) || (book.sourceModifiedAt && Math.abs(book.sourceModifiedAt - file.modifiedAt) > 2000)) diff.changed.push({ book, file });
  }

  const vanished = fromSource.filter((book) => !seenPaths.has(book.sourceUri as string));
  const claimed = new Set<string>();
  for (const file of unmatched) {
    const match = vanished.find((book) => !claimed.has(book.id) && book.fileSize === file.size && fileNameOf(book.sourceUri as string) === file.name);
    if (match) {
      claimed.add(match.id);
      diff.moved.push({ book: match, file });
    } else {
      diff.added.push(file);
    }
  }
  diff.missing = vanished.filter((book) => !claimed.has(book.id) && !book.missing);
  return diff;
}

/** True when a library book (from any source, or copied) already has this exact file. */
export function alreadyKnown(books: MobileBook[], file: ScannedFile) {
  return books.some((book) => book.sourceUri === file.path || (book.fileSize === file.size && book.fileName === file.name));
}

/** A PDF or EPUB still showing a generated cover whose real one was never read. */
export function needsCoverExtraction(book: MobileBook) {
  return (book.fileType === "pdf" || book.fileType === "epub")
    && !book.missing
    && book.thumbnailSource !== "extracted"
    && !book.thumbnailExtractAttempted
    && Boolean(book.storagePath || book.sourceUri);
}
