import { useCallback, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { getBookFiles } from "../components/BookGrid/bookFiles";
import type { SelectionModifiers } from "../components/BookGrid/selectionModifiers";

interface LibrarySelectionOptions {
  /** Books in display order, for Shift+click ranges. */
  displayBooksRef: MutableRefObject<BookWithThumbnail[]>;
  /** The book open in the detail panel: Ctrl/Shift+click starts from it. */
  selectedBook: BookWithThumbnail | null;
  /** Called with clearSelection, so a drag in progress is dropped too. */
  onClear?: () => void;
}

/**
 * Multi-selection of library files. It always holds concrete files, never
 * display items: a merged book card is only a shortcut for "all of its
 * files", so every bulk action, shortcut and drag treats merged books alike.
 */
export function useLibrarySelection({ displayBooksRef, selectedBook, onClear }: LibrarySelectionOptions) {
  const [selectedFileMap, setSelectedFileMap] = useState<Map<string, BookWithThumbnail>>(new Map());
  const selectedHashes = useMemo(() => new Set(selectedFileMap.keys()), [selectedFileMap]);
  const selectedFiles = useMemo(() => Array.from(selectedFileMap.values()), [selectedFileMap]);
  // Anchor for Shift+click range selection (the last book clicked/toggled).
  const selectionAnchorRef = useRef<string | null>(null);
  const selectedHashesRef = useRef(selectedHashes);
  selectedHashesRef.current = selectedHashes;
  const selectedFilesRef = useRef(selectedFileMap);
  selectedFilesRef.current = selectedFileMap;
  // Cards keep the handlers of their first render, so these read the present from refs.
  const openBookRef = useRef(selectedBook);
  openBookRef.current = selectedBook;

  /** Adds every book between the anchor and `book` (in display order). */
  const selectRangeTo = useCallback((book: BookWithThumbnail) => {
    const ordered = displayBooksRef.current;
    const picked = ordered.find((candidate) => candidate.fileHash === selectionAnchorRef.current);
    // A book that is no longer selected starts nothing; the one open in the panel does.
    const anchor = picked && getBookFiles(picked).some((file) => selectedHashesRef.current.has(file.fileHash)) ? picked
      : selectedHashesRef.current.size === 0 ? openBookRef.current : null;
    const anchorIndex = anchor ? ordered.findIndex((candidate) => candidate.fileHash === anchor.fileHash) : -1;
    if (anchorIndex < 0) selectionAnchorRef.current = book.fileHash;
    const targetIndex = ordered.findIndex((candidate) => candidate.fileHash === book.fileHash);
    const range = anchorIndex < 0 || targetIndex < 0
      ? [book]
      : ordered.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1);
    setSelectedFileMap((previous) => {
      const next = new Map(previous);
      for (const item of range) {
        for (const file of getBookFiles(item)) next.set(file.fileHash, file);
      }
      return next;
    });
  }, [displayBooksRef]);

  /**
   * Card click in selection mode (or with Ctrl/Shift held): Ctrl toggles the
   * book, Shift selects the range from the last anchor, a plain click toggles.
   */
  const toggleSelection = useCallback((book: BookWithThumbnail, modifiers?: SelectionModifiers) => {
    if (modifiers?.shiftKey) {
      selectRangeTo(book);
      return;
    }
    selectionAnchorRef.current = book.fileHash;
    const files = getBookFiles(book);
    const openBook = openBookRef.current;
    setSelectedFileMap((previous) => {
      const next = new Map(previous);
      // Ctrl+click on the first book while another one is open in the detail
      // panel starts the selection with both of them.
      if (modifiers?.ctrlKey && next.size === 0 && openBook && openBook.fileHash !== book.fileHash) {
        for (const file of getBookFiles(openBook)) next.set(file.fileHash, file);
      }
      const allSelected = files.every((file) => next.has(file.fileHash));
      for (const file of files) {
        if (allSelected) next.delete(file.fileHash);
        else next.set(file.fileHash, file);
      }
      return next;
    });
  }, [selectRangeTo]);

  /** Format chip click: selects or clears exactly one file of a merged book. */
  const toggleFileSelection = useCallback((file: BookWithThumbnail) => {
    setSelectedFileMap((previous) => {
      const next = new Map(previous);
      if (next.has(file.fileHash)) next.delete(file.fileHash);
      else next.set(file.fileHash, file);
      return next;
    });
  }, []);

  /** Adds a book, and starts the next Shift+click from it. */
  const addToSelection = useCallback((book: BookWithThumbnail) => {
    selectionAnchorRef.current = book.fileHash;
    setSelectedFileMap((previous) => {
      const next = new Map(previous);
      for (const file of getBookFiles(book)) next.set(file.fileHash, file);
      return next;
    });
  }, []);

  /** What a menu opened on `book` acts on: the whole selection when the book is part of it, or else that book alone. */
  const filesForMenu = useCallback((book: BookWithThumbnail) => {
    const selected = getBookFiles(book).some((file) => selectedFilesRef.current.has(file.fileHash));
    return { selection: selected, files: selected ? [...selectedFilesRef.current.values()] : getBookFiles(book) };
  }, []);

  const selectAll = useCallback((books: BookWithThumbnail[]) => {
    setSelectedFileMap(new Map(books.flatMap(getBookFiles).map((file) => [file.fileHash, file])));
  }, []);

  /** Empties the selection only (folder/section change). */
  const resetSelection = useCallback(() => setSelectedFileMap(new Map()), []);

  /** Empties the selection and drops any drag in progress. */
  const clearSelection = useCallback(() => {
    setSelectedFileMap(new Map());
    onClear?.();
  }, [onClear]);

  const getSelectedFile = useCallback((fileHash: string) => selectedFileMap.get(fileHash), [selectedFileMap]);

  return {
    selectedHashes,
    selectedFiles,
    getSelectedFile,
    toggleSelection,
    toggleFileSelection,
    addToSelection,
    filesForMenu,
    selectAll,
    resetSelection,
    clearSelection,
  };
}
