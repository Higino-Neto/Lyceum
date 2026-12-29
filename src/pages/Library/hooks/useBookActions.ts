import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import { isDeviceBook } from "../../../features/kindle/deviceSending";
import { useLibraryContext } from "../../../contexts/LibraryContext";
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

const identity = (book: BookWithThumbnail | null) => (book ? book.bookId || String(book.id) : null);

/** Re-reads a merged book's files and picks the card to show for them. */
async function loadMergedBook(bookId: string, preferredFileHash?: string, excludeFileHash?: string) {
  const variants = ((await window.api.getDocumentsByBookId(bookId)) as BookWithThumbnail[])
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
    if (selectedBook.bookId) {
      show(await loadMergedBook(selectedBook.bookId, preferredFileHash));
      return;
    }
    const updatedBook = await window.api.getBookById(selectedBook.id);
    if (!updatedBook) {
      show(null);
      return;
    }
    show(updatedBook as BookWithThumbnail);
  }, [refreshLibraryState, refreshSelection, selectedBook, setSelectedBook]);

  /** The detail panel deleted one file: keep showing the rest of a merged book. */
  const handleBookDeleted = useCallback(async (deletedFileHash: string) => {
    const remaining = selectedBook?.bookId
      ? await loadMergedBook(selectedBook.bookId, undefined, deletedFileHash)
      : null;
    setSelectedBook(remaining);
    await refreshLibraryState();
  }, [refreshLibraryState, selectedBook, setSelectedBook]);

  const removeVariant = useCallback(async (variant: BookWithThumbnail): Promise<boolean> => {
    const result = await window.api.removeBookFromGroup(variant.fileHash);
    if (!result.success) {
      toast.error(result.error || t("library:toasts.removeFromGroupFailed"));
      return false;
    }
    await refreshLibraryState();
    return true;
  }, [refreshLibraryState, t]);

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

  const mergeFiles = useCallback(async (fileHashes: string[]): Promise<boolean> => {
    const uniqueHashes = Array.from(new Set(fileHashes.filter(Boolean)));
    if (uniqueHashes.length < 2) return false;
    setBusy(true);
    try {
      const result = await window.api.mergeBooks(uniqueHashes);
      if (!result.success) {
        toast.error(result.error || t("library:toasts.mergeBooksFailed"));
        return false;
      }
      toast.success(t("library:toasts.filesMerged", { count: result.mergedCount || uniqueHashes.length }));
      await refreshLibraryState();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("library:toasts.mergeBooksFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }, [refreshLibraryState, t]);

  /** Dissolves a merged book; returns true when it was undone. */
  const unmergeBook = useCallback(async (book: BookWithThumbnail): Promise<boolean> => {
    if (!book.bookId) {
      toast.error(t("library:toasts.mergeWithoutId"));
      return false;
    }
    const result = await window.api.unmergeBooks(book.bookId);
    if (!result.success) {
      toast.error(result.error || t("library:toasts.undoMergeFailed"));
      return false;
    }
    toast.success(t("library:toasts.filesKept", { count: result.documents?.length || 0 }));
    setSelectedBook(null);
    await refreshLibraryState();
    return true;
  }, [refreshLibraryState, setSelectedBook, t]);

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

  /** Detaches files from their merged books; files stay where they are. */
  const separateFiles = useCallback(async (files: BookWithThumbnail[]) => {
    const grouped = files.filter((file) => file.bookId).map((file) => file.fileHash);
    if (grouped.length === 0) return;
    const { failed } = await runForEach(grouped, async (fileHash) =>
      (await window.api.removeBookFromGroup(fileHash)).success);
    await refreshSelectedBook();
    if (failed > 0) toast.error(t("library:toasts.removeFromGroupFailed"));
    else toast.success(t("library:toasts.filesSeparated", { count: grouped.length }));
  }, [refreshSelectedBook, runForEach, t]);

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
    removeVariant,
    moveBook,
    moveBooks,
    mergeFiles,
    unmergeBook,
    setStatusForFiles,
    setRatingForFiles,
    separateFiles,
    regenerateThumbnails,
    removeFiles,
  };
}
