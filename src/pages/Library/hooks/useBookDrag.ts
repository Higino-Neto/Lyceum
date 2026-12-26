import { useCallback, useRef, type DragEvent as ReactDragEvent, type MutableRefObject } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import type { useFolderDragDrop } from "../../../hooks/useFolderDragDrop";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { getBookFiles } from "../components/BookGrid/bookFiles";
import { createBookDragPreview } from "../utils/bookDragPreview";

interface BookDragOptions {
  folderDragDrop: ReturnType<typeof useFolderDragDrop>;
  displayBooksRef: MutableRefObject<BookWithThumbnail[]>;
  selectedHashes: Set<string>;
  /** A book dragged without being selected becomes the selection. */
  onSelect: (book: BookWithThumbnail) => void;
}

/**
 * Dragging book cards: onto folders and books inside the app, and out of the
 * window as real files (handed to the OS once the pointer leaves the window).
 */
export function useBookDrag({ folderDragDrop, displayBooksRef, selectedHashes, onSelect }: BookDragOptions) {
  const { t } = useTranslation();
  const externalBookDragRef = useRef<{
    hashes: string[];
    preview?: string;
    nativeStarted: boolean;
  } | null>(null);

  const handleBookDragStart = useCallback((fileHash: string) => {
    const displayBook = displayBooksRef.current.find((book) => book.fileHash === fileHash);
    const bookFiles = displayBook ? getBookFiles(displayBook) : [];
    const dragsSelection = bookFiles.some((file) => selectedHashes.has(file.fileHash));
    const concreteHashes = dragsSelection
      ? Array.from(selectedHashes)
      : bookFiles.map((file) => file.fileHash);
    if (concreteHashes.length === 0) {
      toast.error(t("library:toasts.noFileToDrag"));
      return;
    }
    // After the browser took its picture of the card.
    if (displayBook && !dragsSelection) window.setTimeout(() => onSelect(displayBook), 0);
    folderDragDrop.startBookDrag(concreteHashes);
    externalBookDragRef.current = {
      hashes: concreteHashes,
      preview: createBookDragPreview(concreteHashes.length),
      nativeStarted: false,
    };
  }, [displayBooksRef, folderDragDrop, onSelect, selectedHashes, t]);

  const handleBookDragMove = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    const session = externalBookDragRef.current;
    if (!session || session.nativeStarted) return;

    const inset = 3;
    const inside = event.clientX > inset && event.clientY > inset &&
      event.clientX < window.innerWidth - inset && event.clientY < window.innerHeight - inset;
    if (inside) return;

    // Chromium reports (0, 0) for a native drag that has already crossed the
    // window boundary on Linux, so `inside === false` is itself the reliable
    // boundary signal (an edge-proximity heuristic missed fast drags).
    session.nativeStarted = true;
    event.preventDefault();
    void window.api.startBookFileDrag?.(session.hashes, session.preview)
      .then((result) => {
        if (!result.success && result.error) toast.error(result.error);
      })
      .finally(() => {
        externalBookDragRef.current = null;
        folderDragDrop.clearDrag();
      });
  }, [folderDragDrop]);

  const handleBookDragEnd = useCallback(() => {
    externalBookDragRef.current = null;
    folderDragDrop.clearDrag();
  }, [folderDragDrop]);

  return { handleBookDragStart, handleBookDragMove, handleBookDragEnd };
}
