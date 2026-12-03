import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import type { ReadingLaunchState } from "../../ReadingPage/ReadingPage";
import type { PdfRenderer } from "../../ReadingPage/components/pdf-reader/pdfRenderer";
import { navigateToReader } from "../../../features/reader-tabs/readerLaunch";
import {
  needsReaderConversion,
  readerErrorKey,
  readerFormatLabel,
} from "../../../features/library/model/readerFormats";

export interface UsbLibraryApi {
  openUsbBook: (filePath: string) => Promise<OpenBookResult>;
  scanUsbBooks?: () => Promise<unknown>;
}

interface OpenBookResult {
  success?: boolean;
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

export const usbLibraryApi = () => window.api as unknown as UsbLibraryApi;

interface BookOpeningOptions {
  /** USB books are read from the device instead of the library database. */
  fromUsb: boolean;
  /** Called when the book was found at a new path (the library moved it). */
  onBookRelocated: () => void;
}

/** Opens library and USB books in the reader, as a tab or a learning edition. */
export function useBookOpening({ fromUsb, onBookRelocated }: BookOpeningOptions) {
  const navigate = useNavigate();
  const { t } = useTranslation();

  /** Loads the file and returns the reader tab state, or null after a toast. */
  const openBookForReading = useCallback(async (
    filePath: string,
    fileHash?: string,
    pdfRenderer?: PdfRenderer,
  ): Promise<ReadingLaunchState | null> => {
    // First open of a MOBI/DOCX/CBZ... builds a cached EPUB; say so instead of looking stuck.
    const preparingToast = needsReaderConversion(filePath)
      ? toast.loading(t("library:reader.preparing", { format: readerFormatLabel(filePath) }))
      : null;
    let result: OpenBookResult | null;
    try {
      result = fromUsb
        ? await usbLibraryApi().openUsbBook(filePath)
        : await window.api.reopenPdf(filePath, fileHash, true); // the reader streams PDFs and EPUBs
    } finally {
      if (preparingToast) toast.dismiss(preparingToast);
    }
    const readerError = readerErrorKey(result?.readerErrorCode);

    if (fromUsb && result && "success" in result && !result.success) {
      toast.error(
        readerError
          ? t(readerError)
          : result.error === "Invalid file type"
            ? t("library:toasts.formatNotOpenable")
            : result.error || t("library:toasts.openFileFailed"),
      );
      return null;
    }
    if (!result) {
      toast.error(t("library:toasts.openFileFailed"));
      return null;
    }
    if ("error" in result) {
      toast.error(readerError ? t(readerError) : result.message || t("library:toasts.openFileFailed"));
      return null;
    }
    if (result.foundAt && result.foundAt !== filePath) {
      toast.success(t("library:toasts.bookFoundElsewhere"));
      onBookRelocated();
    }

    const fileType =
      result.fileType === "epub" || filePath.toLowerCase().endsWith(".epub") ? "epub" : "pdf";

    return {
      fileBuffer: result.fileBuffer,
      fileHash: result.fileHash || fileHash || filePath,
      fileName: result.fileName || filePath.split(/[/\\]/).pop(),
      filePath: result.foundAt || result.filePath || filePath,
      fileType,
      pdfRenderer: fileType === "pdf" ? pdfRenderer : undefined,
      source: fromUsb ? "local" : "library",
      navigationId: crypto.randomUUID(),
    };
  }, [fromUsb, onBookRelocated, t]);

  const openInReader = useCallback(async (
    filePath: string,
    fileHash?: string,
    pdfRenderer?: PdfRenderer,
    options: { openNotebook?: boolean } = {},
  ) => {
    const launchState = await openBookForReading(filePath, fileHash, pdfRenderer);
    if (!launchState) return;
    navigateToReader(navigate, { ...launchState, openNotebook: options.openNotebook });
  }, [navigate, openBookForReading]);

  /** Opens a book from the detail panel (PDFs with PDF.js). */
  const openBook = useCallback(async (book: BookWithThumbnail, options: { openNotebook?: boolean } = {}) => {
    if (!book.filePath) {
      toast.error(t("library:toasts.filePathNotFound"));
      return;
    }
    await openInReader(book.filePath, book.fileHash, book.fileType === "pdf" ? "pdfjs" : undefined, options);
  }, [openInReader, t]);

  /** Opens the book as a `.lyceum` language-learning edition in /reading. */
  const openForLearning = useCallback((book: BookWithThumbnail) => {
    if (!book.filePath || !book.fileHash) {
      toast.error(t("library:toasts.filePathNotFound"));
      return;
    }
    const launchState: ReadingLaunchState = {
      fileHash: book.fileHash,
      fileName: book.title || book.filePath.split(/[/\\]/).pop(),
      filePath: book.filePath,
      fileType: "lyceum",
      source: "library",
      navigationId: crypto.randomUUID(),
    };
    navigate("/reading", { state: launchState });
  }, [navigate, t]);

  return { openBookForReading, openInReader, openBook, openForLearning };
}
