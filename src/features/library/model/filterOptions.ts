import type { TranslationKey } from "../../../i18n";
import type { LibraryFileTypeFilter, LibrarySortOption } from "../../../types/LibraryTypes";

export type SortOption = Exclude<LibrarySortOption, "title" | "recent" | "pages" | "size">;

export const SORT_LABELS: Record<SortOption, TranslationKey> = {
  recent_desc: "library:filters.sort.recent_desc",
  recent_asc: "library:filters.sort.recent_asc",
  title_asc: "library:filters.sort.title_asc",
  title_desc: "library:filters.sort.title_desc",
  pages_desc: "library:filters.sort.pages_desc",
  pages_asc: "library:filters.sort.pages_asc",
  size_desc: "library:filters.sort.size_desc",
  size_asc: "library:filters.sort.size_asc",
  author_asc: "library:filters.sort.author_asc",
  author_desc: "library:filters.sort.author_desc",
  series_asc: "library:filters.sort.series_asc",
  series_desc: "library:filters.sort.series_desc",
  rating_desc: "library:filters.sort.rating_desc",
  rating_asc: "library:filters.sort.rating_asc",
  progress_desc: "library:filters.sort.progress_desc",
  progress_asc: "library:filters.sort.progress_asc",
  type_asc: "library:filters.sort.type_asc",
  type_desc: "library:filters.sort.type_desc",
  added_desc: "library:filters.sort.added_desc",
  added_asc: "library:filters.sort.added_asc",
};

/** Sorts offered in the menu; the rest are reachable from list-view column headers. */
export const SORT_MENU: SortOption[] = [
  "recent_desc",
  "recent_asc",
  "added_desc",
  "title_asc",
  "title_desc",
  "author_asc",
  "series_asc",
  "rating_desc",
  "pages_desc",
  "pages_asc",
  "size_desc",
  "size_asc",
];

export const FILE_TYPE_LABELS: Record<Exclude<LibraryFileTypeFilter, "all">, string> = {
  pdf: "PDF",
  epub: "EPUB",
  docx: "DOCX",
  html: "HTML",
  cbz: "CBZ",
  mobi: "MOBI",
  azw: "AZW",
  azw3: "AZW3",
  azw4: "AZW4",
  kfx: "KFX",
  prc: "PRC",
  txt: "TXT",
  fb2: "FB2",
  cbr: "CBR",
  md: "MD",
  odt: "ODT",
  rtf: "RTF",
  htmlz: "HTMLZ",
  fbz: "FBZ",
  lyceum: "LYCEUM",
};

export const FILE_TYPES = Object.keys(FILE_TYPE_LABELS) as Array<keyof typeof FILE_TYPE_LABELS>;
