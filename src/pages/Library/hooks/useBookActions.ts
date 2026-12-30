import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import { isDeviceBook } from "../../../features/kindle/deviceSending";
import { useLibraryContext } from "../../../contexts/LibraryContext";
import { bookKeyOf } from "../../../core/library/library-books";
import { showUndoJoin } from "../../../features/library/catalog/undoToast";
import type { BookWithThumbnail, ReadingStatus } from "../../../types/LibraryTypes";
import { isAbsoluteFolderPath, pickRepresentativeBook } from "../../../features/library/model/libraryView";

interface BookActionsOptions {
  /** Looks a file up in the selection and the loaded page. */
  findFile: (fileHash: string) => BookWithThumbnail | undefined;
  refreshLibraryState: () => Promise<void>;
  /** The book open in the detail panel. */
  selectedBook: BookWithThumbnail | null;
  /** `preferred` is the file that changed. */
  setSelectedBook: (book: BookWithThumbnail | null, preferred?: string) => void;
  /** Reads again the many selected files that are not on screen. */
  refreshSelection: () => Promise<void>;
}

const identity = (book: BookWithThumbnail | null) => (book ? bookKeyOf(book) : null);

/** Reads the files of a book again, and picks the one to show for them. */
async function loadBook(libraryBookId: string, preferredFileHash?: string, excludeFileHash?: string) {
  const variants = ((await window.api.getFilesOfBook(libraryBookId)) as BookWithThumbnail[])
    .filter((variant) => variant.fileHash !== excludeFileHash);
  if (variants.length === 0) return null;
  const representative = variants.find((variant) => variant.fileHash === preferredFileHash) ||
    pickRepresentativeBook(variants)!;
  return { ...representative, mergedBooks: variants.length > 1 ? variants : undefined };
}

/**
 * Library operations on files: moving, merging, removing, and keeping the
 * detail panel in step with them. Every action works on concrete files, so a
 * merged book is handled as the list of its files.
 */
export function useBookActions({ findFile, refreshLibraryState, selectedBook, setSelectedBook, refreshSelection }: BookActionsOptions) {
  const { t } = useTranslation();
  const { moveBook: moveBookInLibrary } = useLibraryContext();
  const [busy, setBusy] = useState(false);
  const selectedBookRef = useRef(selectedBook);
  selectedBookRef.current = selectedBook;

  /** Reloads the detail panel's book after it changed (or closes the panel). */
  const refreshSelectedBook = useCallback(async (preferredFileHash?: string) => {
    await refreshLibraryState();
    if (!selectedBook) {
      await refreshSelection();
      return;
    }
    // Reading takes a while, and another book may have been selected since.
    const show = (book: BookWithThumbnail | null) => {
      if (identity(selectedBookRef.current) === identity(selectedBook)) setSelectedBook(book, preferredFileHash);
    };

    if (isDeviceBook(selectedBook.fileHash)) {
      show(await window.api.getUsbBook(preferredFileHash ?? selectedBook.fileHash) as BookWithThumbnail | null);
      return;
    }
    show(await loadBook(bookKeyOf(selectedBook), preferredFileHash));
  }, [refreshLibraryState, refreshSelection, selectedBook, setSelectedBook]);

  /** The detail panel deleted one file: keep showing the rest of a merged book. */
  const handleBookDeleted = useCallback(async (deletedFileHash: string) => {
    const remaining = selectedBook ? await loadBook(bookKeyOf(selectedBook), undefined, deletedFileHash) : null;
    setSelectedBook(remaining);
    await refreshLibraryState();
  }, [refreshLibraryState, selectedBook, setSelectedBook]);

  /** Moves exactly one file. Unsynced files are first copied into the library. */
  const moveBook = useCallback(async (fileHash: string, targetFolder: string | null): Promise<boolean> => {
    const book = findFile(fileHash);
    if (book && book.isSynced !== 1 && !isAbsoluteFolderPath(targetFolder)) {
      const result = await window.api.syncDocument(fileHash, "move", targetFolder || undefined);
      if (result.success) {
        await refreshLibraryState();
        return true;
      }
      toast.error(result.error || t("library:toasts.moveToLibraryFailed"));
      return false;
    }

    const result = await moveBookInLibrary(fileHash, targetFolder);
    if (result.success) return true;
    toast.error(result.error || t("library:toasts.moveBookFailed"));
    return false;
  }, [findFile, moveBookInLibrary, refreshLibraryState, t]);

  const moveBooks = useCallback(async (fileHashes: string[], targetFolder: string | null): Promise<boolean> => {
    let moved = 0;
    let failed = 0;
    for (const fileHash of Array.from(new Set(fileHashes))) {
      if (await moveBook(fileHash, targetFolder)) moved++;
      else failed++;
    }
    await refreshLibraryState();
    if (moved > 0) toast.success(t("library:toasts.booksMoved", { count: moved }));
    if (failed > 0) toast.error(t("library:toasts.itemsNotMoved", { count: failed }));
    return failed === 0;
  }, [moveBook, refreshLibraryState, t]);

  /** Runs `action` once per file with the busy flag set; returns the counts. */
  const runForEach = useCallback(async (
    files: string[],
    action: (fileHash: string) => Promise<boolean>,
  ) => {
    setBusy(true);
    let done = 0;
    let failed = 0;
    try {
      for (const fileHash of files) {
        if (await action(fileHash)) done++;
        else failed++;
      }
    } finally {
      setBusy(false);
    }
    return { done, failed };
  }, []);

  /** One reading status for every selected file. */
  const setStatusForFiles = useCallback(async (fileHashes: string[], status: ReadingStatus) => {
    if (fileHashes.length === 0) return;
    try {
      const { failed } = await runForEach(fileHashes, async (fileHash) => {
        const result = await window.api.updateReadingStatus(fileHash, status);
        return !(result && result.success === false);
      });
      await refreshSelectedBook();
      if (failed > 0) toast.error(t("library:detail.updateStatusFailed"));
      else toast.success(t("library:page.bulkStatusUpdated"));
    } catch {
      toast.error(t("library:detail.updateStatusFailed"));
    }
  }, [refreshSelectedBook, runForEach, t]);

  /** One rating, from 0 to 10, for every file. */
  const setRatingForFiles = useCallback(async (fileHashes: string[], rating: number) => {
    try {
      await runForEach(fileHashes, async (fileHash) => {
        await window.api.updateRating(fileHash, rating);
        return true;
      });
      await refreshSelectedBook();
    } catch {
      toast.error(t("library:detail.updateRatingFailed"));
    }
  }, [refreshSelectedBook, runForEach, t]);

  /** Each file becomes a book of its own, as it was before it was joined. */
  const separateFiles = useCallback(async (files: BookWithThumbnail[]): Promise<boolean> => {
    try {
      const { undoId, count } = await window.api.separateFiles(files.map((file) => file.fileHash));
      if (!undoId) return false;
      await refreshSelectedBook();
      showUndoJoin(t("library:toasts.filesSeparated", { count }), undoId, refreshLibraryState);
      return true;
    } catch {
      toast.error(t("library:toasts.separateFailed"));
      return false;
    }
  }, [refreshLibraryState, refreshSelectedBook, t]);

  const regenerateThumbnails = useCallback(async (fileHashes: string[]) => {
    if (fileHashes.length === 0) return;
    const { done, failed } = await runForEach(fileHashes, async (fileHash) =>
      (await window.api.regenerateThumbnail(fileHash)).success);
    await refreshLibraryState();
    toast.success(t("library:toasts.thumbnailsRegenerated", { count: done }));
    if (failed > 0) toast.error(t("library:toasts.thumbnailsFailed", { count: failed }));
  }, [refreshLibraryState, runForEach, t]);

  /** Removes files from the library, and from disk when `deleteFiles`. */
  const removeFiles = useCallback(async (fileHashes: string[], deleteFiles: boolean) => {
    const { done, failed } = await runForEach(fileHashes, async (fileHash) =>
      (await window.api.deleteBook(fileHash, deleteFiles)).success);
    setSelectedBook(null);
    await refreshLibraryState();
    toast.success(t(
      deleteFiles ? "library:toasts.booksDeletedFromDisk" : "library:toasts.booksRemovedFromLibrary",
      { count: done },
    ));
    if (failed > 0) toast.error(t("library:toasts.itemsNotRemoved", { count: failed }));
  }, [refreshLibraryState, runForEach, setSelectedBook, t]);

  return {
    busy,
    refreshSelectedBook,
    handleBookDeleted,
    moveBook,
    moveBooks,
    setStatusForFiles,
    setRatingForFiles,
    separateFiles,
    regenerateThumbnails,
    removeFiles,
  };
}
