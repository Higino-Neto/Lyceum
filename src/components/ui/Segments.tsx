import type { KeyboardEvent, ReactNode } from "react";

interface SegmentsProps<T extends string | number> {
  value: T;
  onChange: (value: T) => void;
  label: string;
  items: { value: T; label: ReactNode; title?: string; disabled?: boolean }[];
  className?: string;
}

/** A few choices side by side, one of them on. */
export function Segments<T extends string | number>({ value, onChange, label, items, className = "" }: SegmentsProps<T>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const usable = items.filter((item) => !item.disabled);
    if (!step || usable.length === 0) return;
    event.preventDefault();
    const next = usable[(usable.findIndex((item) => item.value === value) + step + usable.length) % usable.length]!;
    onChange(next.value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[items.indexOf(next)]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={`flex h-8 rounded-md border border-border bg-background p-0.5 ${className}`}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="radio"
          aria-checked={item.value === value}
          tabIndex={item.value === value ? 0 : -1}
          disabled={item.disabled}
          title={item.title}
          onClick={() => onChange(item.value)}
          className={`min-w-0 flex-1 truncate rounded-sm px-2 text-xs transition-colors disabled:pointer-events-none disabled:opacity-40 ${
            item.value === value ? "bg-surface-muted font-medium text-foreground" : "text-foreground-muted hover:text-foreground"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
