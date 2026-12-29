import { useCallback, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { getBookFiles } from "../components/BookGrid/bookFiles";
import type { SelectionModifiers } from "../components/BookGrid/selectionModifiers";

interface LibrarySelectionOptions {
  /** Books in display order, for Shift ranges. */
  displayBooksRef: MutableRefObject<BookWithThumbnail[]>;
  /** Called with clearSelection, so a drag in progress is dropped too. */
  onClear?: () => void;
}

type Files = Map<string, BookWithThumbnail>;
/** The book the keyboard is on. Its frame is not drawn when it got there by the mouse. */
interface Focus { hash: string; framed: boolean }

const NO_FILES: Files = new Map();
const filesOf = (books: readonly BookWithThumbnail[]): Files =>
  new Map(books.flatMap(getBookFiles).map((file) => [file.fileHash, file]));

/**
 * Selection of the library, with the rules of a file manager: a click selects
 * one book, Ctrl adds or takes one, Shift takes everything from the last one.
 * It holds concrete files, never display items: a merged book is only a
 * shortcut for "all of its files", so bulk actions treat them all alike.
 */
export function useLibrarySelection({ displayBooksRef, onClear }: LibrarySelectionOptions) {
  const [selected, setSelected] = useState<Files>(NO_FILES);
  const [focus, setFocus] = useState<Focus | null>(null);
  const selectedHashes = useMemo(() => new Set(selected.keys()), [selected]);
  const selectedFiles = useMemo(() => [...selected.values()], [selected]);
  /** Where a Shift range starts. */
  const anchorRef = useRef<string | null>(null);
  // Cards keep the handlers of their first render, so these read the present from refs.
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const change = useCallback((next: Files) => {
    selectedRef.current = next;
    setSelected(next);
  }, []);

  /** Click or key on a book. */
  const select = useCallback((book: BookWithThumbnail, modifiers?: Partial<SelectionModifiers>) => {
    const { shiftKey = false, ctrlKey = false } = modifiers ?? {};
    setFocus({ hash: book.fileHash, framed: modifiers?.x === undefined });
    const ordered = displayBooksRef.current;
    if (shiftKey) {
      const target = ordered.findIndex((item) => item.fileHash === book.fileHash);
      const anchor = ordered.findIndex((item) => item.fileHash === anchorRef.current);
      if (anchor < 0) anchorRef.current = book.fileHash;
      const range = anchor < 0 || target < 0 ? [book] : ordered.slice(Math.min(anchor, target), Math.max(anchor, target) + 1);
      change(new Map([...(ctrlKey ? selectedRef.current : []), ...filesOf(range)]));
      return;
    }
    anchorRef.current = book.fileHash;
    if (!ctrlKey) {
      change(filesOf([book]));
      return;
    }
    const files = getBookFiles(book);
    const next = new Map(selectedRef.current);
    const all = files.every((file) => next.has(file.fileHash));
    for (const file of files) {
      if (all) next.delete(file.fileHash);
      else next.set(file.fileHash, file);
    }
    change(next);
  }, [change, displayBooksRef]);

  /** Moves the frame only (Ctrl + arrows). */
  const focusBook = useCallback((book: BookWithThumbnail) => setFocus({ hash: book.fileHash, framed: true }), []);

  /**
   * One format of a book: on a book that is selected a click takes it off or
   * puts it back, and on another one it selects only that file. Ctrl adds it
   * to what is selected elsewhere.
   */
  const selectFile = useCallback((book: BookWithThumbnail, file: BookWithThumbnail, modifiers?: Partial<SelectionModifiers>) => {
    anchorRef.current = book.fileHash;
    setFocus({ hash: book.fileHash, framed: false });
    const current = selectedRef.current;
    if (!modifiers?.ctrlKey && !getBookFiles(book).some((item) => current.has(item.fileHash))) {
      change(new Map([[file.fileHash, file]]));
      return;
    }
    const next = new Map(current);
    if (!next.delete(file.fileHash)) next.set(file.fileHash, file);
    // The last format of the only book selected: the whole book again, never nothing.
    change(next.size > 0 ? next : filesOf([book]));
  }, [change]);

  /** The right button selects the book under it, unless it already is, and says what the menu acts on. */
  const selectForMenu = useCallback((book: BookWithThumbnail) => {
    if (!getBookFiles(book).some((file) => selectedRef.current.has(file.fileHash))) {
      anchorRef.current = book.fileHash;
      setFocus({ hash: book.fileHash, framed: false });
      change(filesOf([book]));
    }
    return [...selectedRef.current.values()];
  }, [change]);

  /** Everything inside the box being drawn; with Ctrl, besides what was selected before. */
  const selectBox = useCallback((books: BookWithThumbnail[], keep: ReadonlyMap<string, BookWithThumbnail>) => {
    const next = new Map([...keep, ...filesOf(books)]);
    const current = selectedRef.current;
    if (next.size === current.size && [...next.keys()].every((hash) => current.has(hash))) return;
    if (books.length > 0) anchorRef.current = books[0]!.fileHash;
    setFocus(null);
    change(next);
  }, [change]);

  const selectAll = useCallback((books: BookWithThumbnail[]) => change(filesOf(books)), [change]);

  const invertSelection = useCallback((books: BookWithThumbnail[]) => {
    const current = selectedRef.current;
    change(new Map([...filesOf(books)].filter(([hash]) => !current.has(hash))));
  }, [change]);

  /** New copies of files that are selected: they changed, or have another hash since `preferred`. */
  const renew = useCallback((book: BookWithThumbnail, preferred?: string) => {
    const files = getBookFiles(book);
    const current = selectedRef.current;
    const ids = new Set([...current.values()].map((file) => file.id));
    const kept = files.filter((file) => ids.has(file.id) || current.has(file.fileHash));
    const changed = current.size === 1 ? files.find((file) => file.fileHash === preferred) : undefined;
    const next = kept.length > 0 ? kept : changed ? [changed] : files;
    change(new Map(next.map((file) => [file.fileHash, file])));
    setFocus((frame) => (frame ? { ...frame, hash: book.fileHash } : frame));
    anchorRef.current = book.fileHash;
  }, [change]);

  const updateFiles = useCallback((files: BookWithThumbnail[]) => {
    const next = new Map(selectedRef.current);
    for (const file of files) if (next.has(file.fileHash)) next.set(file.fileHash, file);
    change(next);
  }, [change]);

  /** Empties the selection only (folder or section change). */
  const resetSelection = useCallback(() => {
    setFocus(null);
    anchorRef.current = null;
    change(NO_FILES);
  }, [change]);

  /** Empties the selection and drops any drag in progress. */
  const clearSelection = useCallback(() => {
    change(NO_FILES);
    onClear?.();
  }, [change, onClear]);

  const getSelectedFile = useCallback((fileHash: string) => selected.get(fileHash), [selected]);

  return {
    selected, selectedHashes, selectedFiles, getSelectedFile, focus,
    select, focusBook, selectFile, selectForMenu, selectBox, selectAll, invertSelection, renew, updateFiles, resetSelection, clearSelection,
  };
}
export type LibrarySelection = ReturnType<typeof useLibrarySelection>;
