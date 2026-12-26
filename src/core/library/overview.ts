/** Totals of a folder, or of the whole library, for the details panel. */

export interface OverviewCount { value: string; count: number }

export interface LibraryOverview {
  /** The formats of one book count once. */
  books: number;
  files: number;
  /** In bytes. */
  size: number;
  pages: number;
  pagesRead: number;
  authors: number;
  /** Mean of the rated books, from 0 to 10. */
  rating: number | null;
  rated: number;
  statuses: OverviewCount[];
  formats: Array<OverviewCount & { size: number }>;
  /** When the last book came in. */
  lastAdded: string | null;
  /** Some of the last books, for their covers. */
  latest: Array<{ id: number; title: string; author: string | null; fileType: string; fileHash: string; thumbnailPath: string | null }>;
}
