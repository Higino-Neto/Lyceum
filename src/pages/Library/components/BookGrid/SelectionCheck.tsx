import { Check, Minus } from "lucide-react";
import { useTranslation } from "../../../../i18n";

/** The box that says a book is selected. On the others it only appears under the pointer. */
export default function SelectionCheck({ picked, partial, onToggle, className = "", size = 14 }: {
  picked: boolean;
  /** Only some of the formats are. */
  partial: boolean;
  onToggle?: () => void;
  className?: string;
  size?: number;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      tabIndex={-1}
      role="checkbox"
      aria-checked={partial ? "mixed" : picked}
      aria-label={t("library:menu.select")}
      onClick={(event) => { event.stopPropagation(); onToggle?.(); }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={`flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-sm border ${
        picked
          ? "lyceum-selection-mark border-primary bg-primary text-primary-foreground"
          : "border-border-strong bg-background text-transparent opacity-0 hover:text-foreground-subtle group-hover:opacity-100"
      } ${className}`}
    >
      {partial ? <Minus size={size} aria-hidden /> : <Check size={size} aria-hidden />}
    </button>
  );
}
