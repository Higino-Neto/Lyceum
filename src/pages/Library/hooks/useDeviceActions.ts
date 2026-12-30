import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { useTranslation } from "../../../i18n";
import { accountDevices } from "../../../features/devices/account/useAccountDevices";
import type { LibraryDevice } from "../../../types/DeviceTypes";

/** Where the name is being changed: the same device is in the sidebar, in a card and in the details. */
export type DeviceNamePlace = "sidebar" | "page" | "details";

export interface DeviceActions {
  renaming: { id: string; place: DeviceNamePlace } | null;
  startRename: (id: string, place: DeviceNamePlace) => void;
  finishRename: (device: LibraryDevice, name: string | null) => void;
  forget: (device: LibraryDevice) => void;
  refresh: () => void;
  openSettings: () => void;
}

export function useDeviceActions(onForgotten: (id: string) => void): DeviceActions {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [renaming, setRenaming] = useState<DeviceActions["renaming"]>(null);

  return {
    renaming,
    startRename: (id, place) => setRenaming({ id, place }),
    finishRename: (device, name) => {
      setRenaming(null);
      const next = name?.trim();
      if (!next || next === device.name) return;
      if (device.link === "account") {
        void accountDevices.rename(device.id, next).catch(() => toast.error(t("library:devices.queue.offline")));
        return;
      }
      // On screen at once; the answer of the main process comes right after.
      queryClient.setQueryData<LibraryDevice[]>(["devices"], (devices) => devices?.map((item) => (item.id === device.id ? { ...item, name: next } : item)));
      void window.api.renameDevice(device.id, next);
    },
    forget: (device) => void (device.link === "account" ? accountDevices.forget(device.id).then(() => true) : window.api.forgetDevice(device.id)).then((done) => {
      if (!done) return;
      onForgotten(device.id);
      toast.success(t("library:devices.forgotten", { name: device.name }));
    }, () => toast.error(t("library:devices.queue.offline"))),
    refresh: () => { void window.api.scanUsbBooks(); void accountDevices.look(); },
    openSettings: () => window.dispatchEvent(new CustomEvent("lyceum:open-settings", { detail: { tab: "devices" } })),
  };
}
