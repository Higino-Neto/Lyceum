import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { loadTransferMode, saveTransferMode, type TransferMode } from "../../features/kindle/deviceSending";
import { KindleOptions, SelectRow, ToggleRow } from "../../features/kindle/SendOptions";
import { READER_CONVERTIBLE_FORMATS, READER_DIRECT_FORMATS, USB_CONVERTIBLE_FORMATS, USB_DIRECT_FORMATS, type EreaderKind } from "../../features/kindle/kindleSendPlan";
import { useSendSettings } from "../../features/kindle/useSendSettings";
import { useAuth } from "../../contexts/AuthContext";
import { useBetaFeature } from "../../features/feature-flags/betaFeatures";
import { sharesShelf, setSharesShelf } from "../../features/devices/account/useAccountDevices";
import { useTranslation } from "../../i18n";
import { SettingsSection } from "./SettingsSection";

const KINDS: EreaderKind[] = ["kindle", "kobo", "ereader"];
const names = (formats: Iterable<string>) => [...formats].map((format) => format.toUpperCase()).join(" · ");

function formatsOf(kind: EreaderKind) {
  const direct = kind === "kindle" ? USB_DIRECT_FORMATS : READER_DIRECT_FORMATS[kind];
  const convertible = kind === "kindle" ? USB_CONVERTIBLE_FORMATS : READER_CONVERTIBLE_FORMATS;
  return { direct: names(direct), converted: names([...convertible].filter((format) => !direct.has(format))), target: kind === "kindle" ? "AZW3" : "EPUB" };
}

/** How books travel between the computer and an e-reader. */
export default function DevicesSettingsPanel() {
  const { t } = useTranslation();
  const settings = useSendSettings();
  const { prefs, setPrefs } = settings;
  const byAccount = useBetaFeature("accountDevices");
  const userId = useAuth().user?.id;
  const [shares, setShares] = useState(sharesShelf);
  const [mode, setMode] = useState(loadTransferMode);
  const { data: connected = [], refetch } = useQuery({
    queryKey: ["connected-devices"],
    queryFn: async () => (await window.api.listKindleDevices()) as Array<{ id: string; name: string; kind: EreaderKind }>,
    enabled: Boolean(window.api?.listKindleDevices),
  });
  useEffect(() => window.api?.onUsbDevicesUpdated?.(() => void refetch()), [refetch]);

  return (
    <div>
      <SettingsSection title={t("settings:devices.transfer.title")}>
        <div className="space-y-4">
          <SelectRow
            label={t("settings:devices.transfer.drag")}
            hint={t("settings:devices.transfer.dragHint")}
            value={mode}
            onChange={(value) => { setMode(value as TransferMode); saveTransferMode(value as TransferMode); }}
            items={(["ask", "copy", "move"] as const).map((value) => ({ value, label: t(`settings:devices.transfer.${value}`) }))}
          />
          <ToggleRow label={t("library:kindle.organizeByAuthor")} hint={t("settings:devices.transfer.byAuthorHint")} checked={prefs.organizeByAuthor} onChange={() => setPrefs({ organizeByAuthor: !prefs.organizeByAuthor })} />
          <ToggleRow label={t("library:kindle.preserveMetadata")} hint={t("library:kindle.preserveMetadataHint")} checked={prefs.preserveMetadata} onChange={() => setPrefs({ preserveMetadata: !prefs.preserveMetadata })} />
        </div>
      </SettingsSection>
      {byAccount && userId && (
        <SettingsSection title={t("settings:devices.account.title")}>
          <ToggleRow label={t("settings:devices.account.share")} hint={t("settings:devices.account.shareHint")} checked={shares} onChange={() => { setSharesShelf(!shares); setShares(!shares); }} />
        </SettingsSection>
      )}
      <SettingsSection title="Kindle">
        <div className="space-y-4"><KindleOptions settings={settings} /></div>
      </SettingsSection>
      <SettingsSection title={t("settings:devices.compatibility.title")} description={t("settings:devices.compatibility.hint")}>
        <ul className="space-y-2">
          {KINDS.map((kind) => {
            const { direct, converted, target } = formatsOf(kind);
            const plugged = connected.filter((device) => device.kind === kind);
            return (
              <li key={kind} className="rounded border border-border bg-background/40 px-3 py-2.5">
                <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                  {t(`settings:devices.kinds.${kind}`)}
                  {plugged.length > 0 && (
                    <span className="flex items-center gap-1.5 text-xs font-normal text-primary">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
                      {plugged.map((device) => device.name).join(", ")}
                    </span>
                  )}
                </p>
                <p className="mt-1.5 text-xs leading-5 text-foreground-muted">{direct}</p>
                <p className="flex flex-wrap items-center gap-1.5 text-xs leading-5 text-foreground-subtle">{converted}<ArrowRight size={12} aria-hidden />{target}</p>
              </li>
            );
          })}
        </ul>
      </SettingsSection>
    </div>
  );
}
