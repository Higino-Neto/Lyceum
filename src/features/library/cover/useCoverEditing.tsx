import { useCallback, useState } from "react";
import { Crop, FileImage, ImageUp, Search } from "lucide-react";
import toast from "react-hot-toast";
import SetThumbnailDialog from "../../../components/SetThumbnailDialog";
import type { MoreMenuAction } from "../../../components/ui/MoreMenu";
import type { CoverCrop, CoverMode } from "../../../core/library/coverCrop";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";

interface CoverEditingOptions {
  /** The book has another cover; writing it in the file gives the file another hash. */
  onChanged: (fileHash: string, thumbnailPath?: string) => void | Promise<void>;
  /** Opens the metadata editor with the covers of the web. */
  onSearchWeb: (book: BookWithThumbnail) => void;
}

/** The ways to change the cover of a book, for any menu, and the dialog they need. */
export function useCoverEditing({ onChanged, onSearchWeb }: CoverEditingOptions) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<{ book: BookWithThumbnail; imagePath: string; own: boolean } | null>(null);

  const startWith = useCallback((book: BookWithThumbnail, imagePath: string) => setEditing({ book, imagePath, own: false }), []);

  const adjust = async (book: BookWithThumbnail) => {
    const imagePath = await window.api.getOwnCover(book.fileHash).catch(() => null) ?? book.thumbnailPath;
    if (imagePath) setEditing({ book, imagePath, own: true });
    else toast.error(t("library:metadata.noOwnCover"));
  };

  const choose = async (book: BookWithThumbnail) => {
    const imagePath = await window.api.openImageDialog();
    if (imagePath) startWith(book, imagePath);
  };

  const restore = async (book: BookWithThumbnail) => {
    const result = await window.api.regenerateThumbnail(book.fileHash);
    if (!result.success) {
      toast.error(t("library:detail.toasts.thumbnailRegenerateFailed"));
      return;
    }
    toast.success(t("library:detail.toasts.thumbnailRegenerated"));
    await onChanged(book.fileHash, result.thumbnailPath);
  };

  const save = async (mode: CoverMode, crop: CoverCrop) => {
    if (!editing) return;
    const { book, imagePath } = editing;
    const result = await window.api.setThumbnail(book.fileHash, imagePath, mode, crop);
    if (!result.success) {
      toast.error(result.error || t("library:detail.toasts.setThumbnailFailed"));
      return;
    }
    if (result.inFile) toast.success(t(mode === "prepend" ? "library:detail.toasts.pageAdded" : "library:detail.toasts.thumbnailReplaced"));
    else toast(t("library:detail.toasts.coverOnlyHere"));
    setEditing(null);
    await onChanged(result.fileHash || book.fileHash, result.thumbnailPath);
  };

  const actionsFor = (book: BookWithThumbnail): MoreMenuAction[] => [
    { id: "adjust", title: t("library:metadata.adjustCover"), icon: <Crop size={14} />, onClick: () => void adjust(book) },
    { id: "computer", title: t("library:detail.coverFromComputer"), icon: <ImageUp size={14} />, onClick: () => void choose(book) },
    { id: "web", title: t("library:detail.coverFromWeb"), icon: <Search size={14} />, onClick: () => onSearchWeb(book) },
    { id: "own", title: t("library:metadata.ownCover"), icon: <FileImage size={14} />, onClick: () => void restore(book) },
  ];

  const dialog = (
    <SetThumbnailDialog
      isOpen={editing !== null}
      imagePath={editing?.imagePath ?? ""}
      fileHash={editing?.book.fileHash ?? ""}
      own={editing?.own ?? false}
      canPrepend={editing?.book.fileType === "pdf"}
      onSetThumbnail={(mode, crop) => void save(mode, crop)}
      onClose={() => setEditing(null)}
    />
  );

  return { actionsFor, startWith, dialog };
}
