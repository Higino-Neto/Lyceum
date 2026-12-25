import { useEffect, useState, type ReactNode } from "react";
import Dialog, { DialogActions } from "../../../components/ui/Dialog";
import { useTranslation } from "../../../i18n";

export interface NameRequest { title: string; initial?: string; detail?: ReactNode; onConfirm: (name: string) => void }

/** Asks for one name: a tag, for one. */
export default function NameDialog({ request, onClose }: { request: NameRequest | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  useEffect(() => { if (request) setName(request.initial ?? ""); }, [request]);
  const clean = name.trim();
  return (
    <Dialog
      open={request !== null}
      title={request?.title ?? ""}
      onClose={onClose}
      onSubmit={() => {
        if (!clean) return;
        request?.onConfirm(clean);
        onClose();
      }}
      footer={<DialogActions cancelLabel={t("common:actions.cancel")} confirmLabel={t("common:actions.save")} onCancel={onClose} confirmDisabled={!clean} />}
    >
      {request?.detail}
      <input
        autoFocus
        value={name}
        maxLength={120}
        aria-label={t("library:catalog.name")}
        placeholder={t("library:catalog.name")}
        onChange={(event) => setName(event.target.value)}
        className="h-9 w-full rounded-sm border border-border bg-background px-3 text-sm text-foreground outline-none placeholder:text-input-placeholder focus:border-primary"
      />
    </Dialog>
  );
}
