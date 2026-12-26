import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import toast from "react-hot-toast";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import { useLibraryContext } from "../../../../contexts/LibraryContext";
import { useTranslation } from "../../../../i18n";

interface CreateFolderDialogProps {
  /** Parent folder of the new one (null = library root); undefined = closed. */
  parentPath: string | null | undefined;
  onClose: () => void;
  /** Path of the new folder in the library. */
  onCreated?: (path: string) => void;
}

export default function CreateFolderDialog({ parentPath, onClose, onCreated }: CreateFolderDialogProps) {
  const { t } = useTranslation();
  const { createFolder } = useLibraryContext();
  const open = parentPath !== undefined;
  const [folderName, setFolderName] = useState("");

  useEffect(() => {
    if (open) setFolderName("");
  }, [open]);

  const confirm = async () => {
    const name = folderName.trim();
    if (!name) {
      toast.error(t("library:toasts.folderNameRequired"));
      return;
    }
    const result = await createFolder(parentPath ?? null, name);
    if (result.success) {
      toast.success(t("library:toasts.folderCreated"));
      onCreated?.(parentPath ? `${parentPath}/${name}` : name);
      onClose();
    } else {
      toast.error(result.error || t("library:toasts.createFolderFailed"));
    }
  };

  return (
    <Dialog
      open={open}
      title={t("library:page.newFolder")}
      icon={<FolderOpen size={18} className="text-primary" />}
      onClose={onClose}
      onSubmit={confirm}
      footer={(
        <DialogActions
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={t("library:page.create")}
          onCancel={onClose}
        />
      )}
    >
      <label className="block space-y-3">
        <span className="block text-xs font-medium uppercase tracking-wide text-foreground-subtle">
          {t("library:page.folderName")}
        </span>
        <input
          type="text"
          value={folderName}
          onChange={(event) => setFolderName(event.target.value)}
          className="h-10 w-full rounded-sm border border-border-strong bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
          autoFocus
        />
      </label>
      <p className="text-xs text-foreground-subtle">
        {t("library:page.destination", { path: parentPath || t("library:page.title") })}
      </p>
    </Dialog>
  );
}
