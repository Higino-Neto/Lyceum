import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { Star } from "lucide-react";
import { formatNumber, useTranslation } from "../../../../i18n";

interface RatingStarsProps {
  /** From 0 to 10; 0 is no rating. */
  value: number;
  /** Left out where it cannot be changed. */
  onChange?: (value: number) => void;
  size?: number;
}

/** The rating in five stars; each half is one point. A click on the present rating takes it away. */
export default function RatingStars({ value, onChange, size = 24 }: RatingStarsProps) {
  const { t, i18n } = useTranslation();
  const [hovered, setHovered] = useState<number | null>(null);
  const shown = hovered ?? value;
  const label = value > 0 ? `${formatNumber(value / 2, i18n.resolvedLanguage)} / 5` : t("library:menu.noRating");
  const pointAt = (event: MouseEvent<HTMLElement>, star: number) => {
    const box = event.currentTarget.getBoundingClientRect();
    return star * 2 - (event.clientX - box.left < box.width / 2 ? 1 : 0);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!step || !onChange) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(Math.max(0, Math.min(10, Math.round(value) + step)));
  };

  return (
    <div
      role="slider"
      tabIndex={onChange ? 0 : -1}
      aria-label={t("library:list.columns.rating")}
      aria-valuemin={0}
      aria-valuemax={10}
      aria-valuenow={value}
      aria-valuetext={label}
      aria-disabled={!onChange}
      title={label}
      onKeyDown={onKeyDown}
      onMouseLeave={() => setHovered(null)}
      className="inline-flex rounded-sm"
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = Math.max(0, Math.min(1, shown / 2 - (star - 1)));
        return (
          <span
            key={star}
            data-star={star}
            onMouseMove={onChange && ((event) => setHovered(pointAt(event, star)))}
            onClick={onChange && ((event) => {
              const point = pointAt(event, star);
              setHovered(null);
              onChange(point === value ? 0 : point);
            })}
            className={`relative px-0.5 ${onChange ? "cursor-pointer" : ""}`}
          >
            <Star size={size} strokeWidth={1.5} className="text-border-strong" aria-hidden />
            {filled > 0 && (
              <span className="absolute inset-y-0 left-0.5 overflow-hidden" style={{ width: size * filled }}>
                <Star size={size} strokeWidth={1.5} className="fill-current text-warning" aria-hidden />
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}
