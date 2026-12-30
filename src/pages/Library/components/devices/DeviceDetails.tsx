import { Pencil, RefreshCw, Settings } from "lucide-react";
import { Tip } from "../../../../components/ui/Tip";
import DeviceIcon from "../../../../features/devices/DeviceIcon";
import { READER_DIRECT_FORMATS, USB_DIRECT_FORMATS } from "../../../../features/kindle/kindleSendPlan";
import { useTranslation } from "../../../../i18n";
import type { LibraryDevice, ReaderKind } from "../../../../types/DeviceTypes";
import type { DeviceActions } from "../../hooks/useDeviceActions";
import { formatFileSize } from "../../utils";
import Facts from "../details/Facts";
import DetailsPanel, { ACTION, PanelTitle } from "../details/panel";
import DeviceName from "./DeviceName";
import { useSeen } from "./useSeen";

/** Properties of the open device, for when no book of it is selected. */
export default function DeviceDetails({ device, actions, onClose }: { device: LibraryDevice; actions: DeviceActions; onClose: () => void }) {
  const { t } = useTranslation();
  const seen = useSeen();
  const { storage } = device;
  const reads = device.accepts ?? (device.kind === "kindle" ? USB_DIRECT_FORMATS : READER_DIRECT_FORMATS[device.kind as Exclude<ReaderKind, "kindle">]);
  const formats = [...reads].map((format) => format.toUpperCase()).join(" · ");
  const buttons = [
    { label: t("library:folders.rename"), icon: <Pencil size={16} />, run: () => actions.startRename(device.id, "details") },
    { label: t("library:kindle.refreshDevices"), icon: <RefreshCw size={16} />, run: actions.refresh },
    { label: t("library:devices.settings"), icon: <Settings size={16} />, run: actions.openSettings },
  ];
  return (
    <DetailsPanel heading={<PanelTitle>{t("library:details.properties")}</PanelTitle>} onClose={onClose}>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <DeviceIcon kind={device.kind} size={40} className={device.connected ? "text-primary" : "text-foreground-subtle"} />
        <h3 className="flex max-w-full text-xl font-semibold leading-tight text-foreground">
          <DeviceName device={device} editing={actions.renaming?.place === "details" && actions.renaming.id === device.id} onFinish={(name) => actions.finishRename(device, name)} label={t("library:devices.name")} className="text-center" />
        </h3>
        <p className="flex items-center gap-1.5 text-sm tabular-nums text-foreground-muted">
          {device.connected && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-success" />}
          {device.bookCount !== null && `${t("library:menu.books", { count: device.bookCount })} · `}{seen(device)}
        </p>
      </div>
      <div className="flex justify-center gap-2">
        {buttons.map((button) => (
          <Tip key={button.label} content={button.label}>
            <button type="button" aria-label={button.label} onClick={button.run} className={ACTION}>{button.icon}</button>
          </Tip>
        ))}
      </div>
      {storage && (
        <section className="border-t border-border pt-4">
          <h3 className="mb-2 flex justify-between gap-3 text-xs text-foreground-subtle">
            {t("library:devices.storage")}
            <span className="tabular-nums">{t("library:devices.free", { free: formatFileSize(storage.free), total: formatFileSize(storage.total) })}</span>
          </h3>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, ((storage.total - storage.free) / storage.total) * 100)}%` }} />
          </div>
        </section>
      )}
      <Facts facts={[
        { label: t("library:devices.connection"), value: device.link === "usb" ? "USB" : t("library:devices.account") },
        { label: t("library:devices.formats"), value: formats, wide: true },
      ]} />
    </DetailsPanel>
  );
}
