import type { MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { MonitorSmartphone, Smartphone, Usb } from "lucide-react";
import CoverImage from "../../../../components/CoverImage";
import { useBetaFeature } from "../../../../features/feature-flags/betaFeatures";
import DeviceIcon from "../../../../features/devices/DeviceIcon";
import { useTranslation } from "../../../../i18n";
import type { LibraryDevice } from "../../../../types/DeviceTypes";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";
import type { DeviceActions } from "../../hooks/useDeviceActions";
import { useLazyThumbnail } from "../BookGrid/useLazyThumbnail";
import DeviceName from "./DeviceName";
import { useSeen } from "./useSeen";

const COVERS = 4;
/** Wide enough apart to tell the covers, and centred. */
const FAN = [-54, -18, 18, 54];

function Cover({ book, offset }: { book: BookWithThumbnail; offset: number }) {
  const cover = useLazyThumbnail(book);
  return (
    <span className="absolute left-1/2 top-0 h-24 w-16 overflow-hidden rounded-sm border border-border bg-surface shadow-md" style={{ transform: `translateX(calc(-50% + ${offset}px))` }}>
      <CoverImage src={cover} alt="" />
    </span>
  );
}

function DeviceCard({ device, renaming, onOpen, onMenu, onFinishRename }: {
  device: LibraryDevice;
  renaming: boolean;
  onOpen: () => void;
  onMenu: (event: MouseEvent) => void;
  onFinishRename: (name: string | null) => void;
}) {
  const { t } = useTranslation();
  const seen = useSeen();
  const { data: books = [] } = useQuery({
    // Under "books" so every library refresh also refreshes the covers.
    queryKey: ["books", "device-covers", device.id, device.bookCount],
    queryFn: async () => (await window.api.listUsbBooks({ deviceId: device.id, sort: "recent_desc", limit: COVERS })).items as BookWithThumbnail[],
    enabled: Boolean(device.bookCount),
  });
  const start = (COVERS - books.length) / 2;
  return (
    <li
      onContextMenu={onMenu}
      className="group relative flex flex-col gap-4 rounded-md border border-border bg-surface p-4 transition-colors hover:border-border-strong hover:bg-surface-muted/50"
    >
      <div className={`relative h-24 ${device.connected ? "" : "opacity-50"}`} aria-hidden>
        {books.length > 0
          ? books.map((book, index) => <Cover key={book.fileHash} book={book} offset={(FAN[Math.floor(start + index)]! + FAN[Math.ceil(start + index)]!) / 2} />)
          : <DeviceIcon kind={device.kind} size={44} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-foreground-subtle" />}
      </div>
      <div className="flex min-w-0 items-center gap-2.5">
        <DeviceIcon kind={device.kind} size={18} className="shrink-0 text-foreground-subtle" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 text-sm font-medium text-foreground">
            <DeviceName device={device} editing={renaming} onFinish={onFinishRename} label={t("library:devices.name")} />
          </div>
          <p className="flex items-center gap-1.5 truncate text-xs tabular-nums text-foreground-subtle">
            {device.connected && <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" />}
            {device.bookCount !== null && `${t("library:menu.books", { count: device.bookCount })} · `}{Boolean(device.waiting) && `${t("library:devices.queue.waiting", { count: device.waiting })} · `}{seen(device)}
          </p>
        </div>
      </div>
      {!renaming && <button type="button" onClick={onOpen} aria-label={device.name} className="absolute inset-0 cursor-pointer rounded-md" />}
    </li>
  );
}

/** Every device, side by side; or how to have the first one. */
export default function DevicesHome({ devices, actions, onOpen, onMenu }: {
  devices: LibraryDevice[];
  actions: DeviceActions;
  onOpen: (id: string) => void;
  onMenu: (event: MouseEvent, device: LibraryDevice) => void;
}) {
  const { t } = useTranslation();
  const byAccount = useBetaFeature("accountDevices");
  if (devices.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <MonitorSmartphone size={40} strokeWidth={1.25} className="text-foreground-subtle" aria-hidden />
        <p className="flex items-center gap-2 text-sm text-foreground"><Usb size={15} className="text-foreground-subtle" aria-hidden />{t("library:devices.empty")}</p>
        {byAccount && <p className="flex items-center gap-2 text-sm text-foreground"><Smartphone size={15} className="text-foreground-subtle" aria-hidden />{t("library:devices.emptyAccount")}</p>}
      </div>
    );
  }
  return (
    <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3 overflow-y-auto p-1">
      {devices.map((device) => (
        <DeviceCard
          key={device.id}
          device={device}
          renaming={actions.renaming?.place === "page" && actions.renaming.id === device.id}
          onOpen={() => onOpen(device.id)}
          onMenu={(event) => onMenu(event, device)}
          onFinishRename={(name) => actions.finishRename(device, name)}
        />
      ))}
    </ul>
  );
}
