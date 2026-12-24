import toast from "react-hot-toast";
import type { NavigateFunction } from "react-router-dom";
import { translate } from "../../i18n";
import type { BookWithThumbnail } from "../../types/LibraryTypes";
import { needsReaderConversion, readerErrorKey, readerFormatLabel } from "./model/readerFormats";
import { navigateToReader } from "../reader-tabs/readerLaunch";

export const SELECT_LIBRARY_FOLDER_EVENT = "lyceum:select-library-folder";

/** Opens a library folder from anywhere (e.g. the command palette). */
export function navigateToLibraryFolder(navigate: NavigateFunction, folderPath: string | null) {
  try {
    localStorage.setItem("lyceum_library_selectedFolder", JSON.stringify(folderPath));
  } catch {
    // The event below still updates a mounted library.
  }
  window.dispatchEvent(new CustomEvent(SELECT_LIBRARY_FOLDER_EVENT, { detail: folderPath }));
  navigate("/library");
}

interface ReopenResult {
  error?: string;
  message?: string;
  foundAt?: string;
  fileBuffer?: ArrayBuffer;
  fileHash?: string;
  fileName?: string;
  filePath?: string;
  fileType?: string;
  readerErrorCode?: string;
}

/** What the reader needs to open a book: the shape of `/reading`'s route state. */
export interface LibraryBookLaunch {
  fileBuffer?: ArrayBuffer;
  fileHash: string;
  fileName: string;
  filePath: string;
  fileType: "pdf" | "epub";
  source: "library";
}

/** Says that a copy for the reader is being made, when it takes long enough to be noticed. */
export function showPreparing(filePath: string): () => void {
  if (!needsReaderConversion(filePath)) return () => undefined;
  let shown: string | null = null;
  const timer = setTimeout(() => {
    shown = toast.loading(translate("library:reader.preparing", { format: readerFormatLabel(filePath) }));
  }, 500);
  return () => {
    clearTimeout(timer);
    if (shown) toast.dismiss(shown);
  };
}

/**
 * Reopens a library book's file (following moved files and preparing cached
 * EPUB conversions) without navigating. Shows a toast and returns null when
 * the book cannot be opened.
 */
export async function resolveLibraryBook(
  book: Pick<BookWithThumbnail, "filePath" | "fileHash">,
): Promise<LibraryBookLaunch | null> {
  const filePath = book.filePath;
  if (!filePath || !window.api?.reopenPdf) return null;
  const stopPreparing = showPreparing(filePath);
  let result: ReopenResult | null = null;
  try {
    result = await window.api.reopenPdf(filePath, book.fileHash, true) as ReopenResult | null; // streamed by the reader
  } finally {
    stopPreparing();
  }
  if (!result || "error" in result) {
    const errorKey = readerErrorKey(result?.readerErrorCode);
    toast.error(errorKey ? translate(errorKey) : result?.message || translate("library:toasts.openFileFailed"));
    return null;
  }
  const fileType = result.fileType === "epub" || filePath.toLowerCase().endsWith(".epub") ? "epub" : "pdf";
  return {
    fileBuffer: result.fileBuffer,
    fileHash: result.fileHash || book.fileHash,
    fileName: result.fileName || filePath.split(/[/\\]/).pop() || filePath,
    filePath: result.foundAt || result.filePath || filePath,
    fileType,
    source: "library",
  };
}

/**
 * Opens a library book in /reading from outside the Library page. Mirrors
 * the library's own open flow (cached EPUB conversion toast, moved files).
 */
export async function openLibraryBook(book: BookWithThumbnail, navigate: NavigateFunction): Promise<boolean> {
  const launch = await resolveLibraryBook(book);
  if (!launch) return false;
  navigateToReader(navigate, launch);
  return true;
}
