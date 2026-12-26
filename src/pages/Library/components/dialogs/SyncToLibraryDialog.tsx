import { useEffect, useState } from "react";
import { Copy, Move } from "lucide-react";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import Select from "../../../../components/ui/Select";
import { useTranslation } from "../../../../i18n";

export interface SyncRequest {
  fileHashes: string[];
  action: "move" | "copy";
}

interface SyncToLibraryDialogProps {
  request: SyncRequest | null;
  /** Folder preselected when the dialog opens. */
  defaultFolder: string;
  folders: string[];
  onConfirm: (request: SyncRequest, targetFolder: string | undefined) => void;
  onClose: () => void;
}

/** Moves or copies books from a watched folder into a library folder. */
export default function SyncToLibraryDialog({ request, defaultFolder, folders, onConfirm, onClose }: SyncToLibraryDialogProps) {
  const { t } = useTranslation();
  const [targetFolder, setTargetFolder] = useState("");

  useEffect(() => {
    if (request) setTargetFolder(defaultFolder);
    // Only when a new request opens the dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const moving = request?.action === "move";
  return (
    <Dialog
      open={Boolean(request)}
      title={moving ? t("library:page.moveToLibrary") : t("library:page.copyToLibrary")}
      icon={moving ? <Move size={18} className="text-primary" /> : <Copy size={18} className="text-primary" />}
      onClose={onClose}
      footer={(
        <DialogActions
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={moving ? t("library:page.move") : t("library:page.copy")}
          onCancel={onClose}
          onConfirm={() => request && onConfirm(request, targetFolder || undefined)}
        />
      )}
    >
      <span className="block text-xs font-medium uppercase tracking-wide text-foreground-subtle">
        {t("library:page.destinationFolder")}
      </span>
      <Select
        value={targetFolder}
        onChange={setTargetFolder}
        className="h-10 w-full text-sm"
        items={[{ value: "", label: t("library:page.root") }, ...folders.map((folder) => ({ value: folder, label: folder }))]}
      />
    </Dialog>
  );
}
