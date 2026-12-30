import type { BookFacets } from "../../../core/library/catalog";
import type {
  LibrarySection,
  LibrarySortOption,
} from "../../../types/LibraryTypes";
import { LIBRARY_STATUS_FILTER_VALUES } from "../../../lib/readingStatus";

export interface LibraryQueryInput {
  section: LibrarySection;
  search: string;
  sort: LibrarySortOption;
  fileTypes: readonly string[];
  selectedFolder: string | null;
  includeSubfolders: boolean;
  visibleStatuses?: readonly string[] | null;
  facets?: BookFacets;
  /** The open device; without one, the books of all that are plugged in. */
  deviceId?: string | null;
}

export interface BuiltLibraryQuery {
  section: LibrarySection;
  search: string;
  sort: LibrarySortOption;
  fileType: string;
  folderPath: string | null;
  includeSubfolders: boolean;
  readingStatuses?: string[] | null;
  facets?: BookFacets;
  deviceId?: string;
}

/** Builds the transport query without leaking view-state rules into the page. */
export function buildLibraryQuery(input: LibraryQueryInput): BuiltLibraryQuery {
  // As in the other filters, none chosen means all.
  const readingStatuses = input.visibleStatuses?.length && input.visibleStatuses.length < LIBRARY_STATUS_FILTER_VALUES.length
    ? [...input.visibleStatuses]
    : undefined;
  return {
    section: input.section,
    search: input.search,
    sort: input.sort,
    fileType: input.fileTypes.length === 0 ? "all" : input.fileTypes.join(","),
    folderPath: input.section === "usb" ? null : input.selectedFolder,
    includeSubfolders: input.includeSubfolders,
    readingStatuses,
    ...(input.facets && Object.keys(input.facets).length > 0 ? { facets: input.facets } : {}),
    ...(input.section === "usb" && input.deviceId ? { deviceId: input.deviceId } : {}),
  };
}
