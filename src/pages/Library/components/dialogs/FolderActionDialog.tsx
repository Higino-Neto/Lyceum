import { useEffect, useState } from "react";
import { FolderOpen, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import { useLibraryContext } from "../../../../contexts/LibraryContext";
import { useTranslation } from "../../../../i18n";
import type { FolderInfo } from "../../../../types/LibraryTypes";

export interface FolderAction {
  mode: "rename" | "delete";
  folder: FolderInfo;
}

interface FolderActionDialogProps {
  action: FolderAction | null;
  onClose: () => void;
  /** After a successful delete, so the page can leave the deleted folder. */
  onDeleted: (folder: FolderInfo) => void;
}

/** Rename or delete a library folder (from the folder grid / book grid menus). */
export default function FolderActionDialog({ action, onClose, onDeleted }: FolderActionDialogProps) {
  const { t } = useTranslation();
  const { renameFolder, deleteFolder } = useLibraryContext();
  const [value, setValue] = useState("");

  useEffect(() => {
    if (action) setValue(action.folder.name);
  }, [action]);

  const confirm = async () => {
    if (!action) return;
    if (action.mode === "rename") {
      const newName = value.trim();
      if (!newName) {
        toast.error(t("library:toasts.folderNameRequired"));
        return;
      }
      const toastId = toast.loading(t("library:folderTree.toasts.renaming"));
      const result = await renameFolder(action.folder.fullPath, newName);
      if (result.success) {
        toast.success(t("library:toasts.folderRenamed"), { id: toastId });
        onClose();
      } else {
        toast.error(result.error || t("library:toasts.renameFolderFailed"), { id: toastId });
      }
      return;
    }

    const result = await deleteFolder(action.folder.fullPath, true);
    if (result.success) {
      toast.success(t("library:toasts.folderDeleted"));
      onDeleted(action.folder);
      onClose();
    } else {
      toast.error(result.error || t("library:toasts.deleteFolderFailed"));
    }
  };

  const deleting = action?.mode === "delete";
  return (
    <Dialog
      open={Boolean(action)}
      title={deleting ? t("library:page.deleteFolder") : t("library:page.renameFolder")}
      icon={deleting
        ? <Trash2 size={18} className="text-destructive" />
        : <FolderOpen size={18} className="text-primary" />}
      onClose={onClose}
      onSubmit={confirm}
      footer={(
        <DialogActions
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={deleting ? t("common:actions.delete") : t("common:actions.save")}
          tone={deleting ? "danger" : "primary"}
          onCancel={onClose}
        />
      )}
    >
      {deleting ? (
        <>
          <p className="text-sm text-foreground-muted">
            {t("library:page.deleteFolderConfirm", { name: action?.folder.name })}
          </p>
          <p className="text-xs text-foreground-subtle">{t("library:page.deleteFolderWarning")}</p>
        </>
      ) : (
        <label className="block space-y-3">
          <span className="block text-xs font-medium uppercase tracking-wide text-foreground-subtle">
            {t("library:page.folderName")}
          </span>
          <input
            type="text"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="h-10 w-full rounded-sm border border-border-strong bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
            autoFocus
          />
        </label>
      )}
    </Dialog>
  );
}
