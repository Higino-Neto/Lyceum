import type { DragEvent, MouseEvent } from "react";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";
import { setBookDragImage } from "../../utils/bookDragPreview";
import { getFileSelectionState } from "./bookFiles";
import { areBooksEqual } from "./bookListLayout";
import { getSelectionModifiers, type SelectionModifiers } from "./selectionModifiers";

/** What a card, a tile and a row have in common. */
export interface BookItemProps {
  book: BookWithThumbnail;
  onOpen: (book: BookWithThumbnail) => void;
  onSelect?: (book: BookWithThumbnail, modifiers: Partial<SelectionModifiers>) => void;
  onContextSelect?: (book: BookWithThumbnail, modifiers: SelectionModifiers) => void;
  onSelectFile?: (book: BookWithThumbnail, file: BookWithThumbnail, modifiers: Partial<SelectionModifiers>) => void;
  /** The keyboard is on it. */
  framed?: boolean;
  /** Its files wait to be pasted elsewhere. */
  cut?: boolean;
  /** Comma-joined hashes of this book's selected files (see getSelectedFilesKey). */
  selectedFilesKey?: string;
  /** Files a drag that starts on it takes along. */
  dragCount?: (book: BookWithThumbnail) => number;
  onDragStart?: (fileHash: string) => void;
  onDragMove?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  canDropOnBook?: (book: BookWithThumbnail) => boolean;
  onDropOnBook?: (book: BookWithThumbnail, event: DragEvent<HTMLDivElement>) => void;
}

/** Clicks, keys, menu and drag of a book, the same in the three views. */
export function useBookItem({
  book, onOpen, onSelect, onContextSelect, cut = false, selectedFilesKey = "", dragCount,
  onDragStart, onDragMove, onDragEnd, canDropOnBook, onDropOnBook,
}: BookItemProps) {
  const selection = getFileSelectionState(book, selectedFilesKey);
  const picked = selection !== "none";
  return {
    picked,
    partial: selection === "partial",
    dimmed: cut ? "opacity-50" : "",
    /** The box in the corner adds the book to the others, without Ctrl. */
    toggle: onSelect && (() => onSelect(book, { ctrlKey: true })),
    handlers: {
      "data-book": book.fileHash,
      "aria-selected": picked,
      onClick: (event: MouseEvent) => (onSelect ? onSelect(book, getSelectionModifiers(event)) : onOpen(book)),
      onDoubleClick: (event: MouseEvent) => {
        if (onSelect && !event.shiftKey && !event.ctrlKey && !event.metaKey) onOpen(book);
      },
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        onContextSelect?.(book, getSelectionModifiers(event));
      },
      draggable: Boolean(onDragStart),
      onDragStartCapture: (event: DragEvent<HTMLDivElement>) => {
        event.dataTransfer.effectAllowed = "copyMove";
        event.dataTransfer.setData("application/x-lyceum-book", book.fileHash);
        setBookDragImage(event.dataTransfer, Math.max(1, dragCount?.(book) ?? 1));
        onDragStart?.(book.fileHash);
      },
      onDrag: onDragMove,
      onDragEndCapture: () => onDragEnd?.(),
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        if (!canDropOnBook?.(book)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        if (!canDropOnBook?.(book)) return;
        event.preventDefault();
        event.stopPropagation();
        onDropOnBook?.(book, event);
      },
    },
  };
}

const COMPARED = ["framed", "cut", "selectedFilesKey", "onSelect", "onSelectFile", "onContextSelect", "onDragStart", "canDropOnBook", "onDropOnBook"] as const;

/** For `memo`: only what changes how a book looks draws it again. */
export function areItemsEqual<P extends BookItemProps>(previous: P, next: P, ...others: (keyof P)[]): boolean {
  return areBooksEqual(previous.book, next.book)
    && COMPARED.every((key) => previous[key] === next[key])
    && others.every((key) => previous[key] === next[key]);
}
