import { useEffect, useState } from "react";
import { ArrowRight, Copy, FolderInput, Move, TabletSmartphone } from "lucide-react";
import Dialog from "../../../../components/ui/Dialog";
import Select from "../../../../components/ui/Select";
import { InfoHint } from "../../../../components/ui/Tip";
import { getKindleBookFormat } from "../../../../features/kindle/kindleConversion";
import { planUsbBook, type EreaderKind } from "../../../../features/kindle/kindleSendPlan";
import { useTranslation } from "../../../../i18n";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";

export interface ConnectedDevice {
  id: string;
  name: string;
  kind: EreaderKind;
}

export interface TransferRequest {
  files: BookWithThumbnail[];
  /** Where the books go: the devices to choose from, or a folder of the library. */
  to: { devices: ConnectedDevice[]; chosen?: string } | { folder: string | null };
}

interface DeviceTransferDialogProps {
  request: TransferRequest | null;
  folders: string[];
  /** Whether books are turned into AZW3 for a Kindle. */
  convertToAzw3: boolean;
  /** `target` is the id of a device, or a folder. */
  onConfirm: (request: TransferRequest, target: string, action: "copy" | "move", remember: boolean) => void;
  onClose: () => void;
}

/** What each book becomes on the device, counted: "2 EPUB → AZW3". */
function plansOf(files: BookWithThumbnail[], device: ConnectedDevice | undefined, convertToAzw3: boolean) {
  const lines = new Map<string, { from: string; to: string | null; count: number }>();
  for (const file of files) {
    const from = getKindleBookFormat(file).toUpperCase();
    const plan = planUsbBook(from, { convertToAzw3, device: device?.kind });
    const to = plan.action === "unsupported" ? null : plan.target.toUpperCase();
    const line = lines.get(`${from}:${to}`) ?? { from, to, count: 0 };
    lines.set(`${from}:${to}`, { ...line, count: line.count + 1 });
  }
  return [...lines.values()];
}

/** Copy or move, for books going between the computer and an e-reader. */
export default function DeviceTransferDialog({ request, folders, convertToAzw3, onConfirm, onClose }: DeviceTransferDialogProps) {
  const { t } = useTranslation();
  const [target, setTarget] = useState("");
  const [remember, setRemember] = useState(false);
  const devices = request && "devices" in request.to ? request.to.devices : null;

  useEffect(() => {
    if (!request) return;
    setTarget("devices" in request.to ? request.to.chosen ?? request.to.devices[0]?.id ?? "" : request.to.folder ?? "");
    setRemember(false);
  }, [request]);

  const device = devices?.find((item) => item.id === target);
  const plans = devices && request ? plansOf(request.files, device, convertToAzw3) : [];
  const nothing = devices !== null && plans.every((plan) => plan.to === null);
  // Windows only lets the books of these devices be copied.
  const stuck = !devices && Boolean(request?.files.every((file) => file.fileHash.startsWith("mtp:")));
  const folderItems = [...new Set(["", target, ...folders])].map((folder) => ({ value: folder, label: folder || t("library:folders.root") }));
  const confirm = (action: "copy" | "move") => request && onConfirm(request, target, action, remember);
  const button = "flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <Dialog
      open={Boolean(request)}
      title={t(devices ? "library:transfer.sendTitle" : "library:transfer.bringTitle", { count: request?.files.length ?? 0 })}
      icon={devices ? <TabletSmartphone size={18} className="text-primary" /> : <FolderInput size={18} className="text-primary" />}
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} className="mr-auto cursor-pointer rounded-sm px-4 py-2 text-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground">
            {t("common:actions.cancel")}
          </button>
          <button type="button" onClick={() => confirm("move")} disabled={nothing || stuck} className={`${button} border border-border text-foreground hover:bg-surface-muted`}>
            <Move size={14} aria-hidden />
            {t("library:page.move")}
          </button>
          <button type="button" autoFocus onClick={() => confirm("copy")} disabled={nothing} className={`${button} bg-primary text-primary-foreground hover:bg-primary-hover`}>
            <Copy size={14} aria-hidden />
            {t("library:page.copy")}
          </button>
        </>
      )}
    >
      <div className="space-y-4">
        <div>
          <span className="mb-1.5 flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-foreground-subtle">
            {devices ? t("library:transfer.device") : t("library:page.destinationFolder")}
            <InfoHint text={t(devices ? "library:transfer.moveToDeviceHint" : stuck ? "library:transfer.copyOnlyHint" : "library:transfer.moveToFolderHint")} />
          </span>
          <Select
            value={target}
            onChange={setTarget}
            ariaLabel={devices ? t("library:transfer.device") : t("library:page.destinationFolder")}
            className="h-10 w-full text-sm"
            items={devices ? devices.map((item) => ({ value: item.id, label: item.name })) : folderItems}
          />
        </div>
        {plans.length > 0 && (
          <ul className="space-y-1 text-sm text-foreground-muted">
            {plans.map(({ from, to, count }) => (
              <li key={`${from}:${to}`} className="flex items-center gap-2">
                <span className="w-8 text-right tabular-nums text-foreground">{count}</span>
                {from}
                {to === null ? <span className="text-destructive">{t("library:transfer.unsupported")}</span> : to !== from && (
                  <><ArrowRight size={13} className="text-foreground-subtle" aria-hidden />{to}</>
                )}
              </li>
            ))}
          </ul>
        )}
        <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground-muted">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="accent-primary" />
          {t("library:transfer.remember")}
          <InfoHint text={t("library:transfer.rememberHint")} />
        </label>
      </div>
    </Dialog>
  );
}
