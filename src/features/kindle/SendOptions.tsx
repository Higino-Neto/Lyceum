import type { ReactNode } from "react";
import Select from "../../components/ui/Select";
import { InfoHint } from "../../components/ui/Tip";
import type { ConversionOptions } from "../../contexts/ConversionQueueContext";
import { useTranslation, type TranslationKey } from "../../i18n";
import { KINDLE_IMAGE_PRESETS, isKindleImagePreset, type KindleImagePresetId } from "../../lib/lyceum/images/imagePresets";
import type { PageNumbersMode } from "./deviceSending";
import type { SendSettings } from "./useSendSettings";

const KINDLE_MODELS = Object.keys(KINDLE_IMAGE_PRESETS) as KindleImagePresetId[];

function Toggle({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`flex h-5 w-9 flex-shrink-0 items-center rounded-full p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-primary" : "bg-border-strong"
      }`}
    >
      <span className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${checked ? "translate-x-4" : "translate-x-0"}`} />
    </button>
  );
}

function OptionRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1 text-sm text-foreground">
          {label}
          {hint && <InfoHint text={hint} label={label} />}
        </p>
      </div>
      {children}
    </div>
  );
}

export function ToggleRow({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return (
    <OptionRow label={label} hint={hint}>
      <Toggle checked={checked} disabled={disabled} onChange={onChange} label={label} />
    </OptionRow>
  );
}

export function SelectRow({ label, hint, value, items, disabled, onChange }: {
  label: string;
  hint?: string;
  value: string;
  items: Array<{ value: string; label: string }>;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-1 text-sm text-foreground">
          {label}
          {hint && <InfoHint text={hint} label={label} />}
        </p>
        <div className="w-44 flex-shrink-0">
          <Select value={value} onChange={onChange} disabled={disabled} ariaLabel={label} items={items} className="h-8 w-full text-xs" />
        </div>
      </div>
    </div>
  );
}

/** What only a Kindle asks: its own format, the model, and real page numbers. */
export function KindleOptions({ settings, disabled }: { settings: SendSettings; disabled?: boolean }) {
  const { t } = useTranslation();
  const { prefs, setPrefs, pageNumbers, setPageNumbers, conversionOptions, setConversionOptions } = settings;
  const modelValue = isKindleImagePreset(conversionOptions.imagePreset) ? conversionOptions.imagePreset : "original";
  return (
    <>
      <ToggleRow label={t("library:kindle.convertAzw3")} hint={t("library:kindle.convertAzw3Hint")} checked={prefs.convertToAzw3} disabled={disabled} onChange={() => setPrefs({ convertToAzw3: !prefs.convertToAzw3 })} />
      {prefs.convertToAzw3 && (
        <>
          <SelectRow
            label={t("library:kindle.options.model")}
            hint={t("library:kindle.options.modelHint")}
            value={modelValue}
            disabled={disabled}
            onChange={(value) => setConversionOptions(isKindleImagePreset(value)
              ? { imagePreset: value, kindleProfile: KINDLE_IMAGE_PRESETS[value].kindleProfile }
              : { imagePreset: "original" })}
            items={["original", ...KINDLE_MODELS].map((value) => ({ value, label: t(`conversion:options.images.presets.${value}` as TranslationKey) }))}
          />
          <SelectRow
            label={t("library:kindle.options.pdfLayout")}
            hint={t(`library:kindle.options.pdfLayoutHint.${conversionOptions.epubLayout || "auto"}` as TranslationKey)}
            value={conversionOptions.epubLayout || "auto"}
            disabled={disabled}
            onChange={(value) => setConversionOptions({ epubLayout: value as ConversionOptions["epubLayout"] })}
            items={(["auto", "reflow", "fixed-layout"] as const).map((value) => ({ value, label: t(`library:kindle.conversion.layouts.${value}`) }))}
          />
          <SelectRow
            label={t("library:kindle.options.fonts")}
            hint={t(`library:kindle.options.fontsHint.${conversionOptions.kindleFontSizes === "original" ? "original" : "kindle"}` as TranslationKey)}
            value={conversionOptions.kindleFontSizes === "original" ? "original" : "kindle"}
            disabled={disabled}
            onChange={(value) => setConversionOptions({ kindleFontSizes: value as "kindle" | "original" })}
            items={(["kindle", "original"] as const).map((value) => ({ value, label: t(`library:kindle.conversion.fonts.${value}`) }))}
          />
        </>
      )}
      <SelectRow
        label={t("library:kindle.pageNumbers.label")}
        hint={t(`library:kindle.pageNumbers.hint.${pageNumbers}`)}
        value={pageNumbers}
        disabled={disabled}
        onChange={(value) => setPageNumbers(value as PageNumbersMode)}
        items={(["auto", "estimate", "off"] as const).map((value) => ({ value, label: t(`library:kindle.pageNumbers.${value}`) }))}
      />
    </>
  );
}
