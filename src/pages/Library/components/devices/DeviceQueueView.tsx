import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Clock, RotateCcw, UploadCloud, X } from "lucide-react";
import toast from "react-hot-toast";
import CoverImage from "../../../../components/CoverImage";
import { Tip } from "../../../../components/ui/Tip";
import DeviceIcon from "../../../../features/devices/DeviceIcon";
import { accountDevices } from "../../../../features/devices/account/useAccountDevices";
import type { DeviceTransfer } from "../../../../features/devices/account/model";
import { useTranslation } from "../../../../i18n";
import type { LibraryDevice } from "../../../../types/DeviceTypes";
import type { BookWithThumbnail, DocumentRecord } from "../../../../types/LibraryTypes";
import { formatFileSize, getFileTypeLabel } from "../../utils";
import { useLazyThumbnail } from "../BookGrid/useLazyThumbnail";

const BUTTON = "flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm bg-surface/90 text-foreground shadow-sm hover:bg-surface-muted";

function QueuedBook({ transfer, source, sentHere }: { transfer: DeviceTransfer; source: DocumentRecord | undefined; sentHere: boolean }) {
  const { t } = useTranslation();
  const type = transfer.file_name.split(".").pop() ?? "";
  const cover = useLazyThumbnail((source ?? { title: transfer.title, author: null, fileType: type, fileHash: transfer.sha256, filePath: transfer.file_name }) as BookWithThumbnail);
  const failed = transfer.state === "failed";
  const state = failed ? "library:devices.queue.refusedState" : transfer.state === "uploading" ? "library:devices.queue.uploading" : "library:devices.queue.inQueue";
  const Icon = failed ? AlertCircle : transfer.state === "uploading" ? UploadCloud : Clock;
  const act = (work: Promise<unknown>) => void work.catch(() => toast.error(t("library:devices.queue.offline")));
  const button = (label: string, icon: ReactNode, run: () => void) => (
    <Tip content={label}><button type="button" aria-label={`${label}: ${transfer.title}`} onClick={run} className={BUTTON}>{icon}</button></Tip>
  );
  return (
    <li className="group flex min-w-0 flex-col gap-2 rounded-sm border border-border bg-surface p-2">
      <div className="relative aspect-[2/3] overflow-hidden rounded-sm">
        <div className="h-full opacity-60"><CoverImage src={cover} alt="" /></div>
        <span title={t(state)} className={`absolute bottom-2 left-2 rounded-full bg-surface/90 p-1.5 shadow-sm ${failed ? "text-destructive" : "text-foreground"}`}>
          <Icon size={15} aria-label={t(state)} />
        </span>
        <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {failed && sentHere && button(t("library:devices.queue.retry"), <RotateCcw size={15} />, () => act(accountDevices.retry(transfer.id)))}
          {button(t("library:devices.queue.cancel"), <X size={15} />, () => act(accountDevices.cancel(transfer.id)))}
        </div>
      </div>
      <p className="truncate text-sm text-foreground" title={transfer.title}>{transfer.title}</p>
      <p className="flex justify-between gap-2 text-xs tabular-nums text-foreground-subtle"><span>{getFileTypeLabel(type, transfer.file_name)}</span><span>{formatFileSize(transfer.size)}</span></p>
    </li>
  );
}

/** What is waiting for a device of the account. */
export default function DeviceQueueView({ device, queue, sources }: { device: LibraryDevice; queue: DeviceTransfer[]; sources: Record<string, string> }) {
  const { t } = useTranslation();
  const { data: files = [] } = useQuery({
    queryKey: ["books", "library-files"],
    queryFn: async () => ((await window.api?.getDocuments?.()) ?? []) as DocumentRecord[],
    staleTime: 60_000,
  });
  if (queue.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <DeviceIcon kind={device.kind} size={40} className="text-foreground-subtle" />
        <p className="flex items-center gap-2 text-sm text-foreground"><CheckCircle2 size={15} className="text-foreground-subtle" aria-hidden />{t("library:devices.queue.empty")}</p>
      </div>
    );
  }
  return (
    <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3 overflow-y-auto p-1">
      {queue.map((transfer) => (
        <QueuedBook key={transfer.id} transfer={transfer} sentHere={transfer.id in sources} source={files.find((file) => file.fileHash === sources[transfer.id])} />
      ))}
    </ul>
  );
}
