import { useEffect, useState } from "react";
import { BookOpenText, Moon, Smartphone, Sun } from "lucide-react";
import { useTranslation } from "../i18n";
import { ReaderControls, hasNativeReaderControls, updateReaderControls, useReaderControls } from "./readerControls";

/**
 * Screen brightness and the e-ink look, shared by every reader on the phone.
 * The slider drives the real backlight while a book is open; the phone button
 * hands it back to the system.
 */
export function ReaderDisplayControls({ eink, onEink }: { eink: boolean; onEink: (eink: boolean) => void }) {
  const { t } = useTranslation();
  const controls = useReaderControls();
  const native = hasNativeReaderControls();
  const [system, setSystem] = useState(0.5);
  const automatic = controls.brightness < 0;

  useEffect(() => {
    if (!native || !automatic) return;
    void ReaderControls.brightness().then(({ value }) => setSystem(value)).catch(() => undefined);
  }, [automatic, native]);

  const value = Math.round((automatic ? system : controls.brightness) * 100);
  return (
    <div className="space-y-2">
      {native && (
        <div className="flex items-center gap-3 rounded-2xl border border-border px-4 py-2">
          <Moon size={16} className="shrink-0 text-foreground-subtle" aria-hidden />
          <input
            type="range"
            min={2}
            max={100}
            value={value}
            onChange={(event) => updateReaderControls({ brightness: Number(event.target.value) / 100, brightnessChosen: true })}
            className="h-10 min-w-0 flex-1 accent-primary"
            aria-label={t("mobile:pdf.brightnessAriaLabel")}
          />
          <Sun size={17} className="shrink-0 text-foreground" aria-hidden />
          <button
            type="button"
            aria-pressed={automatic}
            aria-label={t("mobile:reader.systemBrightness")}
            onClick={() => updateReaderControls({ brightness: -1, brightnessChosen: false })}
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${automatic ? "bg-primary-muted text-primary" : "bg-surface-muted text-foreground-muted"}`}
          >
            <Smartphone size={17} />
          </button>
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={eink}
        onClick={() => onEink(!eink)}
        className={`flex min-h-12 w-full items-center gap-3 rounded-2xl border px-4 text-left text-sm font-semibold ${eink ? "border-primary bg-primary-muted text-primary" : "border-border text-foreground"}`}
      >
        <BookOpenText size={18} aria-hidden />
        <span className="flex-1">{t("mobile:reader.eink")}</span>
        <span className={`h-6 w-10 rounded-full p-0.5 transition-colors ${eink ? "bg-primary" : "bg-border-strong"}`} aria-hidden>
          <span className={`block h-5 w-5 rounded-full bg-background transition-transform ${eink ? "translate-x-4" : ""}`} />
        </span>
      </button>
    </div>
  );
}
