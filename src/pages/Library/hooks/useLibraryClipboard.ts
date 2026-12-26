import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import { shouldHandleFileClipboardShortcut } from "../../../utils/fileClipboardShortcuts";

interface LibraryClipboardOptions {
  selectedHashes: Set<string>;
  /** Paste target. */
  selectedFolder: string | null;
  moveBooks: (fileHashes: string[], targetFolder: string | null) => Promise<boolean>;
  clearSelection: () => void;
  refreshLibraryState: () => Promise<void>;
}

/**
 * Ctrl/Cmd+C, X and V on the selected books: copy also puts the files on the
 * system clipboard; cut + paste moves them into the open folder.
 */
export function useLibraryClipboard({
  selectedHashes,
  selectedFolder,
  moveBooks,
  clearSelection,
  refreshLibraryState,
}: LibraryClipboardOptions) {
  const { t } = useTranslation();
  const [cutBookHashes, setCutBookHashes] = useState<string[]>([]);
  const [copiedBookHashes, setCopiedBookHashes] = useState<string[]>([]);
  // Read the latest mover without re-attaching the listener on every render.
  const moveBooksRef = useRef(moveBooks);
  moveBooksRef.current = moveBooks;

  /** Puts the files in the clipboard of the system, and remembers them for a paste here. */
  const copyFiles = useCallback((fileHashes: string[]) => {
    setCopiedBookHashes(fileHashes);
    setCutBookHashes([]);
    void window.api.copyBookFiles?.(fileHashes).then((result) => {
      if (result?.success) toast.success(t("library:toasts.filesCopied", { count: result.count }));
      else if (result?.error) toast.error(result.error);
    });
  }, [t]);

  useEffect(() => {
    const handleClipboardShortcuts = (event: KeyboardEvent) => {
      if (!shouldHandleFileClipboardShortcut(event)) return;
      const key = event.key.toLowerCase();
      const concreteHashes = Array.from(selectedHashes);

      if (key === "c" && concreteHashes.length > 0) {
        event.preventDefault();
        copyFiles(concreteHashes);
      } else if (key === "x" && concreteHashes.length > 0) {
        event.preventDefault();
        setCutBookHashes(concreteHashes);
        setCopiedBookHashes([]);
        toast.success(t("library:toasts.itemsReadyToMove", { count: concreteHashes.length }));
      } else if (key === "v" && cutBookHashes.length > 0) {
        event.preventDefault();
        void moveBooksRef.current(cutBookHashes, selectedFolder).then((success) => {
          if (success) {
            setCutBookHashes([]);
            clearSelection();
          }
        });
      } else if (key === "v" && copiedBookHashes.length > 0) {
        event.preventDefault();
        void window.api.copyBooks(copiedBookHashes, selectedFolder).then(async (result) => {
          if (result.copied > 0) {
            toast.success(t("library:toasts.booksCopied", { count: result.copied }));
            await refreshLibraryState();
          }
          if (result.failed > 0) {
            toast.error(result.error || t("library:toasts.someBooksNotCopied"));
          }
        });
      }
    };
    window.addEventListener("keydown", handleClipboardShortcuts);
    return () => window.removeEventListener("keydown", handleClipboardShortcuts);
  }, [clearSelection, copyFiles, copiedBookHashes, cutBookHashes, refreshLibraryState, selectedHashes, selectedFolder, t]);

  return copyFiles;
}
