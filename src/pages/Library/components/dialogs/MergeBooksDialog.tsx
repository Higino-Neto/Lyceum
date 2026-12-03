import { GitMerge } from "lucide-react";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import { useTranslation } from "../../../../i18n";

interface MergeBooksDialogProps {
  open: boolean;
  count: number;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Groups the selected files as formats of one book. */
export default function MergeBooksDialog({ open, count, busy, onConfirm, onCancel }: MergeBooksDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      title={t("library:books.mergeBooks")}
      icon={<GitMerge size={18} className="text-primary" />}
      onClose={busy ? undefined : onCancel}
      footer={(
        <DialogActions
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={busy ? t("library:page.merging") : t("library:page.merge")}
          onCancel={onCancel}
          onConfirm={onConfirm}
          cancelDisabled={busy}
          confirmDisabled={busy || count < 2}
        />
      )}
    >
      <p className="text-sm text-foreground-muted">{t("library:page.mergeBooksBody")}</p>
      <div className="rounded-sm border border-border bg-background px-3 py-2 text-xs text-foreground-subtle">
        {t("library:page.selectedFiles", { count })}
      </div>
    </Dialog>
  );
}
