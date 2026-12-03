import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import { useTranslation } from "../../../../i18n";

interface BulkDeleteDialogProps {
  open: boolean;
  count: number;
  busy: boolean;
  onConfirm: (deleteFiles: boolean) => void;
  onCancel: () => void;
}

/** Removes the selected files from the library, optionally deleting them from disk. */
export default function BulkDeleteDialog({ open, count, busy, onConfirm, onCancel }: BulkDeleteDialogProps) {
  const { t } = useTranslation();
  const [deleteFiles, setDeleteFiles] = useState(false);

  useEffect(() => {
    if (open) setDeleteFiles(false);
  }, [open]);

  return (
    <Dialog
      open={open}
      title={t("library:page.confirmDelete")}
      icon={<Trash2 size={18} className="text-destructive" />}
      onClose={busy ? undefined : onCancel}
      footer={(
        <DialogActions
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={busy ? t("library:page.removing") : t("common:actions.remove")}
          tone="danger"
          onCancel={onCancel}
          onConfirm={() => onConfirm(deleteFiles)}
          cancelDisabled={busy}
          confirmDisabled={busy || count === 0}
        />
      )}
    >
      <p className="text-sm text-foreground-muted">
        {t("library:page.removeFromLibraryBody", { count })}
      </p>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={deleteFiles}
          onChange={(event) => setDeleteFiles(event.target.checked)}
          className="h-4 w-4 cursor-pointer accent-primary"
        />
        {t("library:page.deleteFilesAlso", { count })}
      </label>
    </Dialog>
  );
}
