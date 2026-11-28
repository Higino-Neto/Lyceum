import { NOTE_COLORS, type NoteColor } from "../../../core/notes";
import { useTranslation } from "../../../i18n";
import { NOTE_SWATCHES } from "../noteColors";

interface NoteColorDotsProps {
  value?: NoteColor | null;
  onChange: (color: NoteColor) => void;
  size?: "sm" | "md";
  /** Label prefix for screen readers, e.g. "Highlight" → "Highlight yellow". */
  actionLabel?: string;
}

export function NoteColorDots({ value, onChange, size = "md", actionLabel }: NoteColorDotsProps) {
  const { t } = useTranslation();
  const dot = size === "sm" ? "h-3.5 w-3.5" : "h-[18px] w-[18px]";
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label={t("notes:color.label")}>
      {NOTE_COLORS.map((color) => {
        const name = t(`notes:color.${color}`);
        const selected = value === color;
        return (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={actionLabel ? `${actionLabel}: ${name}` : name}
            title={actionLabel ? `${actionLabel}: ${name}` : name}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(color)}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <span
              className={`${dot} rounded-full transition-transform ${selected ? "scale-110 ring-2 ring-foreground/70 ring-offset-1 ring-offset-surface" : ""}`}
              style={{ backgroundColor: NOTE_SWATCHES[color] }}
            />
          </button>
        );
      })}
    </div>
  );
}
