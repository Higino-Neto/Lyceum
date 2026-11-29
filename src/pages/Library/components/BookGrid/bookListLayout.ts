import type { BookWithThumbnail } from "../../../../types/LibraryTypes";

export type ListRowDensity = "compact" | "comfortable" | "large";

/** Row heights per density (kept in sync with the virtualizer estimate). */
export const LIST_ROW_HEIGHT: Record<ListRowDensity, number> = {
  compact: 40,
  comfortable: 56,
  large: 72,
};

/** Narrow panes stack a metadata line under the title, so rows need room. */
export function listRowHeight(density: ListRowDensity, compact: boolean) {
  return compact ? Math.max(LIST_ROW_HEIGHT[density], 60) : LIST_ROW_HEIGHT[density];
}

export function areBooksEqual(previous: BookWithThumbnail, next: BookWithThumbnail) {
  const previousMergedSignature = previous.mergedBooks
    ?.map((book) => `${book.fileHash}:${book.thumbnail || ""}:${book.thumbnailPath || ""}:${book.readingStatus || ""}:${book.rating || 0}`)
    .join("|");
  const nextMergedSignature = next.mergedBooks
    ?.map((book) => `${book.fileHash}:${book.thumbnail || ""}:${book.thumbnailPath || ""}:${book.readingStatus || ""}:${book.rating || 0}`)
    .join("|");

  return (
    previous.id === next.id &&
    previous.fileHash === next.fileHash &&
    previous.title === next.title &&
    previous.author === next.author &&
    previous.series === next.series &&
    previous.seriesIndex === next.seriesIndex &&
    previous.publisher === next.publisher &&
    previous.language === next.language &&
    previous.publishDate === next.publishDate &&
    previous.isbn === next.isbn &&
    previous.filePath === next.filePath &&
    previous.thumbnail === next.thumbnail &&
    previous.thumbnailPath === next.thumbnailPath &&
    previous.numPages === next.numPages &&
    previous.fileType === next.fileType &&
    previous.fileSize === next.fileSize &&
    previous.lastOpenedAt === next.lastOpenedAt &&
    previous.importedAt === next.importedAt &&
    previous.createdAt === next.createdAt &&
    previous.processingStatus === next.processingStatus &&
    previous.readingStatus === next.readingStatus &&
    previous.currentPage === next.currentPage &&
    previous.rating === next.rating &&
    previousMergedSignature === nextMergedSignature
  );
}
