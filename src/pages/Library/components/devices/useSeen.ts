import { formatDate, useTranslation } from "../../../../i18n";
import type { LibraryDevice } from "../../../../types/DeviceTypes";

/** "Connected", or when the device was last plugged in. */
export function useSeen() {
  const { t, i18n } = useTranslation();
  return (device: LibraryDevice) => {
    if (device.connected) return t("library:devices.connected");
    const seen = new Date(device.lastSeen);
    const time = seen.toLocaleTimeString(i18n.resolvedLanguage, { hour: "2-digit", minute: "2-digit" });
    const today = seen.toDateString() === new Date().toDateString();
    return t("library:devices.lastSeen", { date: today ? time : formatDate(seen, i18n.resolvedLanguage) });
  };
}
