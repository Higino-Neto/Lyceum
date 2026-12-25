import { useEffect, useState } from "react";
import { FolderOpen, Key } from "lucide-react";
import toast from "react-hot-toast";
import type { MetadataPreferences, MetadataPreferencesInput } from "../../../electron/services/metadata-settings";
import { useTranslation } from "../../i18n";
import { InfoHint } from "../ui/Tip";

const SWITCHES = ["writeToFile", "keepBackup", "sidecar"] as const;

/** What happens to the files when the data of a book changes. */
export default function MetadataSettings() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<MetadataPreferences | null>(null);
  const [key, setKey] = useState("");
  useEffect(() => { void window.api?.getMetadataSettings?.().then(setSettings); }, []);
  if (!settings) return null;

  const save = async (input: MetadataPreferencesInput) => {
    try {
      setSettings(await window.api.saveMetadataSettings(input));
      return true;
    } catch {
      toast.error(t("settings:metadata.failed"));
      return false;
    }
  };
  const saveKey = async (googleBooksKey: string) => { if (await save({ googleBooksKey })) setKey(""); };

  return (
    <ul className="space-y-2">
      {SWITCHES.map((name) => {
        const label = t(`settings:metadata.${name}.title`);
        return (
          <li key={name} className="flex items-center justify-between gap-4 rounded border border-border bg-background/40 px-3 py-2.5">
            <p className="flex items-center gap-1 text-sm font-medium text-foreground">
              {label}
              <InfoHint text={t(`settings:metadata.${name}.description`)} />
            </p>
            <span className="flex items-center gap-2">
              {name === "keepBackup" && (
                <button type="button" title={t("settings:metadata.showBackups")} aria-label={t("settings:metadata.showBackups")} onClick={() => void window.api.showMetadataBackups()} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground">
                  <FolderOpen size={14} />
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={settings[name]}
                aria-label={label}
                disabled={name === "keepBackup" && !settings.writeToFile}
                onClick={() => void save({ [name]: !settings[name] })}
                className={`flex h-5 w-9 flex-shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${settings[name] ? "bg-primary" : "bg-border-strong"}`}
              >
                <span className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${settings[name] ? "translate-x-4" : "translate-x-0"}`} />
              </button>
            </span>
          </li>
        );
      })}
      <li className="rounded border border-border bg-background/40 px-3 py-2.5">
        <form className="flex flex-wrap items-center justify-between gap-3" onSubmit={(event) => { event.preventDefault(); if (key.trim()) void saveKey(key); }}>
          <p className="flex items-center gap-1 text-sm font-medium text-foreground">
            <Key size={14} className="text-foreground-subtle" />
            {t("settings:metadata.googleKey.title")}
            <InfoHint text={t("settings:metadata.googleKey.description")} />
          </p>
          <span className="flex items-center gap-2">
            <input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              aria-label={t("settings:metadata.googleKey.title")}
              placeholder={settings.hasGoogleBooksKey ? "••••••••" : ""}
              className="h-8 w-48 rounded-sm border border-border bg-surface px-2 text-xs text-foreground outline-none focus:border-primary"
            />
            {key.trim() ? (
              <button type="submit" className="h-8 cursor-pointer rounded-sm bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover">{t("common:actions.save")}</button>
            ) : settings.hasGoogleBooksKey && (
              <button type="button" onClick={() => void saveKey("")} className="h-8 cursor-pointer rounded-sm px-3 text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground">{t("common:actions.remove")}</button>
            )}
          </span>
        </form>
      </li>
    </ul>
  );
}
