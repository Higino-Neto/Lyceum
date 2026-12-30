import type { DragEvent, KeyboardEvent, MouseEvent } from "react";
import { Clock } from "lucide-react";
import DeviceIcon from "../../../../features/devices/DeviceIcon";
import { useTranslation } from "../../../../i18n";
import type { LibraryDevice } from "../../../../types/DeviceTypes";
import DeviceName from "./DeviceName";
import { useSeen } from "./useSeen";

interface DeviceRowProps {
  device: LibraryDevice;
  selected: boolean;
  dropTarget: boolean;
  renaming: boolean;
  onSelect: () => void;
  onStartRename: () => void;
  onFinishRename: (name: string | null) => void;
  onContextMenu: (event: MouseEvent) => void;
  drop: Record<"onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop", (event: DragEvent) => void>;
}

/** A device under "Devices" in the sidebar. */
export default function DeviceRow({ device, selected, dropTarget, renaming, onSelect, onStartRename, onFinishRename, onContextMenu, drop }: DeviceRowProps) {
  const { t } = useTranslation();
  const seen = useSeen();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") onSelect();
    else if (event.key === "F2") onStartRename();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={selected ? "page" : undefined}
      title={seen(device)}
      onClick={() => { if (!renaming) onSelect(); }}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      {...drop}
      className={`flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pl-8 pr-2 text-sm transition-colors ${
        dropTarget
          ? "bg-primary-muted text-primary ring-1 ring-focus-ring"
          : selected ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted/50 hover:text-foreground"
      }`}
    >
      <span className={`relative shrink-0 text-foreground-subtle ${device.connected ? "" : "opacity-50"}`}>
        <DeviceIcon kind={device.kind} />
        {device.connected && <span aria-hidden className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-success ring-2 ring-background" />}
      </span>
      <DeviceName device={device} editing={renaming} onFinish={onFinishRename} label={t("library:devices.name")} className={`flex-1 ${device.connected ? "" : "opacity-60"}`} />
      {Boolean(device.waiting) && !renaming && (
        <span title={t("library:devices.queue.waiting", { count: device.waiting })} className="mr-5 flex items-center gap-1 rounded-sm bg-surface-muted px-1.5 py-0.5 text-xs tabular-nums text-foreground-subtle">
          <Clock size={11} aria-hidden />{device.waiting}
        </span>
      )}
      {device.bookCount !== null && !renaming && (
        <span className={`mr-5 rounded-sm bg-surface-muted px-1.5 py-0.5 text-xs tabular-nums text-foreground-subtle ${device.connected ? "" : "opacity-60"}`}>{device.bookCount}</span>
      )}
    </div>
  );
}
