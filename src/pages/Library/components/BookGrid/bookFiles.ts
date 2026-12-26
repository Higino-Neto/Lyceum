import type { BookWithThumbnail } from "../../../../types/LibraryTypes";

/** Files that make up one library item: every format of a merged book, or the book itself. */
export function getBookFiles(book: BookWithThumbnail): BookWithThumbnail[] {
  return book.mergedBooks?.length ? book.mergedBooks : [book];
}

/** Stable key of which of this book's files are selected; keeps memoized rows cheap. */
export function getSelectedFilesKey(book: BookWithThumbnail, selectedHashes: Set<string>): string {
  if (selectedHashes.size === 0) return "";
  return getBookFiles(book)
    .filter((file) => selectedHashes.has(file.fileHash))
    .map((file) => file.fileHash)
    .join(",");
}

export type FileSelectionState = "none" | "partial" | "all";

export function getFileSelectionState(book: BookWithThumbnail, selectedFilesKey: string): FileSelectionState {
  if (!selectedFilesKey) return "none";
  const selectedCount = selectedFilesKey.split(",").length;
  return selectedCount >= getBookFiles(book).length ? "all" : "partial";
}

/** How many labels fit in a room given in letters: always one, and all or enough to leave a "+N" beside them. */
export function fittingLabels(labels: readonly string[], room: number): number {
  const total = labels.reduce((sum, label) => sum + label.length, 0);
  if (total <= room) return labels.length;
  let used = 2;
  let count = 0;
  while (count < labels.length - 1 && used + labels[count]!.length <= room) used += labels[count++]!.length;
  return Math.max(1, count);
}
