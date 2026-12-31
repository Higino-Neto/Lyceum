import { useEffect, useState } from "react";
import { ArrowRight, Copy, FolderInput, Move, TabletSmartphone } from "lucide-react";
import Dialog from "../../../../components/ui/Dialog";
import Select from "../../../../components/ui/Select";
import { InfoHint } from "../../../../components/ui/Tip";
import { getKindleBookFormat } from "../../../../features/kindle/kindleConversion";
import { isAccountBook, MAX_ACCOUNT_FILE } from "../../../../features/devices/account/model";
import type { DeviceKind, ReaderKind } from "../../../../types/DeviceTypes";
import { planUsbBook } from "../../../../features/kindle/kindleSendPlan";
import { useTranslation } from "../../../../i18n";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";

export interface ConnectedDevice {
  id: string;
  name: string;
  kind: DeviceKind;
  /** What a device of the account opens: its books go as they are. */
  accepts?: string[];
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

type Plan = { from: string; to: string | null; tooLarge?: boolean };

function planFor(file: BookWithThumbnail, device: ConnectedDevice | undefined, convertToAzw3: boolean): Plan {
  const from = getKindleBookFormat(file).toUpperCase();
  if (device?.accepts) {
    const tooLarge = (file.fileSize ?? 0) > MAX_ACCOUNT_FILE;
    return { from, to: !tooLarge && device.accepts.includes(from.toLowerCase()) ? from : null, tooLarge };
  }
  const plan = planUsbBook(from, { convertToAzw3, device: device?.kind as ReaderKind | undefined });
  return { from, to: plan.action === "unsupported" ? null : plan.target.toUpperCase() };
}

/** Whether a device of the account takes this book. */
// eslint-disable-next-line react-refresh/only-export-components -- the rule this dialog shows
export const goesByAccount = (file: BookWithThumbnail, device: ConnectedDevice) => planFor(file, device, false).to !== null;

/** What each book becomes on the device, counted: "2 EPUB → AZW3". */
function plansOf(files: BookWithThumbnail[], device: ConnectedDevice | undefined, convertToAzw3: boolean) {
  const lines = new Map<string, Plan & { count: number }>();
  for (const file of files) {
    const plan = planFor(file, device, convertToAzw3);
    const key = `${plan.from}:${plan.to}:${plan.tooLarge ?? false}`;
    lines.set(key, { ...plan, count: (lines.get(key)?.count ?? 0) + 1 });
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
            <InfoHint text={t(devices ? "library:transfer.moveToDeviceHint" : stuck ? "library:transfer.copyOnlyHint" : request?.files.every((file) => isAccountBook(file.fileHash)) ? "library:devices.queue.moveHint" : "library:transfer.moveToFolderHint")} />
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
            {plans.map(({ from, to, count, tooLarge }) => (
              <li key={`${from}:${to}:${tooLarge}`} className="flex items-center gap-2">
                <span className="w-8 text-right tabular-nums text-foreground">{count}</span>
                {from}
                {to === null ? <span className="text-destructive">{t(tooLarge ? "library:devices.queue.tooLarge" : "library:transfer.unsupported")}</span> : to !== from && (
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
