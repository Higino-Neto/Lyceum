import type { CoverCrop } from "./coverCrop";
import type { DocumentMetadataPatch } from "./document-metadata";

/** What the files of a book share. Each file may still have its own value for one of them. */
export const SHARED_BOOK_FIELDS = [
  "title", "subtitle", "author", "translator", "description", "isbn", "publisher", "publishDate", "language", "asin",
  "subject", "mainSubject", "mainSubjectLabel", "series", "seriesIndex", "authorSort", "titleSort", "thumbnailPath",
] as const;
export type SharedBookField = (typeof SHARED_BOOK_FIELDS)[number];

/** What the files of one book have in common. A file of a device has no book, so it is one by itself. */
export const bookKeyOf = (file: { fileHash: string; libraryBookId?: string | null }): string => file.libraryBookId || file.fileHash;

/**
 * A change of metadata. `scope`: "book" is the value of every file that has none of its own, "file" makes it
 * the file's own. Without one, it goes where the file takes the value from.
 */
export interface BookChange {
  fileHash: string;
  patch: DocumentMetadataPatch;
  scope?: "book" | "file";
  /** Fields where the file goes back to the value of the book. */
  attach?: SharedBookField[];
}

/** The values of a book, and which fields each file has as its own. */
export interface LibraryBookRecord {
  id: string;
  values: Partial<Record<SharedBookField, string | null>> & { rating: number };
  detached: Record<string, SharedBookField[]>;
}

/** Files to become one book. `patch`: what was chosen for it. */
export interface JoinGroup {
  fileHashes: string[];
  patch?: DocumentMetadataPatch;
  thumbnailPath?: string;
}
export type JoinCover =
  | { kind: "web"; url: string }
  | { kind: "image"; path: string; crop?: CoverCrop }
  | { kind: "stored"; fileHash: string };
/** The same as the window asks for it: the cover is still to be made. */
export interface JoinRequest {
  fileHashes: string[];
  patch?: DocumentMetadataPatch;
  cover?: JoinCover;
}
export type JoinFailure = "missing" | "single" | "failed";
export interface JoinResult {
  /** To take everything back. Null when nothing was joined. */
  undoId: string | null;
  joined: Array<{ libraryBookId: string; fileHashes: string[] }>;
  /** By position in what was asked. */
  failed: Array<{ index: number; reason: JoinFailure }>;
  /** Books that were joined with the cover they had. */
  coversFailed?: number;
}
