/**
 * "lyceum" opens the language-learning reader. Its tabs carry the source
 * book path/hash; the reader prepares the `.lyceum` package itself, so no
 * file buffer is held in tab state.
 */
export type FileType = "pdf" | "epub" | "lyceum";
export type PdfRenderer = "pdfjs";

/**
 * What a reading tab shows:
 * - `book`: a local PDF/EPUB/learning document identified by `fileHash`;
 * - `newtab`: the new tab page with the omnibox;
 * - `web`: an article extracted from `url`;
 * - `notes`: the Caderno (there is at most one; it follows the reader beside it).
 */
export type TabKind = "book" | "newtab" | "web" | "notes";

/**
 * A tab's current page, and one entry of its back/forward history.
 * `fileType`, `filePath`, `libraryDocumentId` and `pdfRenderer` are only
 * meaningful for `book`; `url` only for `web` (whose `fileHash` is a stable
 * `web:` key derived from the URL).
 */
export interface TabLocation {
  kind: TabKind;
  fileHash: string;
  fileName: string;
  fileType: FileType;
  filePath?: string;
  libraryDocumentId?: string;
  pdfRenderer?: PdfRenderer;
  source: "library" | "local";
  url?: string;
}

export interface DocumentTab extends TabLocation {
  id: string;
  position: number;
  isActive: boolean;
  buffer?: ArrayBuffer;
  isLoading?: boolean;
  isResolved?: boolean;
  loadError?: string;
  back: TabLocation[];
  forward: TabLocation[];
}

/** Two tabs shown side by side; `ratio` is the left pane's share (0..1). */
export interface SplitPair {
  leftId: string;
  rightId: string;
  ratio: number;
}

export interface PersistedDocumentTab extends TabLocation {
  id: string;
  position: number;
  back?: TabLocation[];
  forward?: TabLocation[];
}
