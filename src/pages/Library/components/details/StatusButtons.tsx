import { useTranslation } from "../../../../i18n";
import { READING_STATUS_OPTIONS } from "../../../../lib/readingStatus";
import type { ReadingStatus } from "../../../../types/LibraryTypes";

interface StatusButtonsProps {
  /** Undefined when the books have different ones. */
  value: ReadingStatus | undefined;
  onChange: (status: ReadingStatus) => void;
  disabled?: boolean;
}

/** How far the reading is, one click away. A click on the present one takes it away. */
export default function StatusButtons({ value, onChange, disabled }: StatusButtonsProps) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("library:sections.readingStatus")} className="grid grid-cols-4 gap-1">
      {READING_STATUS_OPTIONS.map((option) => {
        const chosen = value === option.value;
        const label = t(option.labelKey);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={chosen}
            disabled={disabled}
            title={label}
            onClick={() => onChange(chosen ? "unknown" : option.value)}
            className={`h-8 min-w-0 cursor-pointer truncate rounded-sm px-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              chosen ? "bg-primary-muted font-medium text-primary" : "bg-surface-muted text-foreground-muted hover:text-foreground"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
