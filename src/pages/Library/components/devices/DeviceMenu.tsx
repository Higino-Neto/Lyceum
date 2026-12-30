import { BookOpen, Pencil, RefreshCw, Settings, Unlink } from "lucide-react";
import ContextMenu from "../../../../components/ui/ContextMenu";
import { useTranslation } from "../../../../i18n";
import type { LibraryDevice } from "../../../../types/DeviceTypes";
import type { DeviceActions, DeviceNamePlace } from "../../hooks/useDeviceActions";

export interface DeviceMenuTarget { x: number; y: number; device: LibraryDevice; place: DeviceNamePlace }

/** Menu of the right button on a device. */
export default function DeviceMenu({ target, actions, onOpen, onClose }: {
  target: DeviceMenuTarget;
  actions: DeviceActions;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { device } = target;
  return (
    <ContextMenu
      key={`${target.x}:${target.y}:${device.id}`}
      x={target.x}
      y={target.y}
      label={device.name}
      title={device.name}
      onClose={onClose}
      entries={[
        { id: "open", label: t("library:menu.open"), icon: <BookOpen size={14} />, onSelect: () => onOpen(device.id) },
        { id: "rename", label: t("library:folders.rename"), icon: <Pencil size={14} />, keys: "F2", onSelect: () => actions.startRename(device.id, target.place) },
        { id: "refresh", label: t("library:kindle.refreshDevices"), icon: <RefreshCw size={14} />, onSelect: actions.refresh },
        { id: "settings", label: t("library:devices.settings"), icon: <Settings size={14} />, onSelect: actions.openSettings },
        "separator",
        { id: "forget", label: t("library:devices.forget"), icon: <Unlink size={14} />, danger: true, onSelect: () => actions.forget(device) },
      ]}
    />
  );
}
