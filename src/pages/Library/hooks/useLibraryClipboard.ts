import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import { isAccountBook } from "../../../features/devices/account/model";
import { shouldHandleFileClipboardShortcut } from "../../../utils/fileClipboardShortcuts";

interface LibraryClipboardOptions {
  selectedHashes: Set<string>;
  /** Paste target. */
  selectedFolder: string | null;
  moveBooks: (fileHashes: string[], targetFolder: string | null) => Promise<boolean>;
  /** Pastes copied books that are on a device, and says whether there were any. */
  bringCopies: (fileHashes: string[], targetFolder: string | null) => boolean;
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
  bringCopies,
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
    // The ones of a phone have no file here yet: they can only be pasted in the library.
    const files = fileHashes.filter((hash) => !isAccountBook(hash));
    if (files.length === 0) return;
    void window.api.copyBookFiles?.(files).then((result) => {
      if (result?.success) toast.success(t("library:toasts.filesCopied", { count: result.count }));
      else if (result?.error) toast.error(result.error);
    });
  }, [t]);

  const cutHashes = useMemo(() => new Set(cutBookHashes), [cutBookHashes]);
  const cancelCut = useCallback(() => setCutBookHashes([]), []);

  /** Moves what was cut, or copies what was copied, into the open folder. */
  const paste = useCallback(() => {
    if (cutBookHashes.length > 0) {
      void moveBooksRef.current(cutBookHashes, selectedFolder).then((success) => {
        if (success) {
          setCutBookHashes([]);
          clearSelection();
        }
      });
      return;
    }
    if (copiedBookHashes.length === 0 || bringCopies(copiedBookHashes, selectedFolder)) return;
    void window.api.copyBooks(copiedBookHashes, selectedFolder).then(async (result) => {
      if (result.copied > 0) {
        toast.success(t("library:toasts.booksCopied", { count: result.copied }));
        await refreshLibraryState();
      }
      if (result.failed > 0) toast.error(result.error || t("library:toasts.someBooksNotCopied"));
    });
  }, [bringCopies, clearSelection, copiedBookHashes, cutBookHashes, refreshLibraryState, selectedFolder, t]);
  const canPaste = cutBookHashes.length + copiedBookHashes.length > 0;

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
      } else if (key === "v" && canPaste) {
        event.preventDefault();
        paste();
      }
    };
    window.addEventListener("keydown", handleClipboardShortcuts);
    return () => window.removeEventListener("keydown", handleClipboardShortcuts);
  }, [canPaste, copyFiles, paste, selectedHashes, t]);

  return { copyFiles, cutHashes, cancelCut, paste, canPaste };
}
