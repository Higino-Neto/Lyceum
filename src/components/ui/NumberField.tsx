import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslation } from "../../i18n";

const REPEAT_AFTER_MS = 350;
const REPEAT_EVERY_MS = 70;

interface NumberFieldProps {
  value: number;
  onChange: (value: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  /** Shown in place of the number until it is edited (the value is not the reader's own). */
  placeholder?: string;
  /** Only the number, for a place that already has buttons or a slider. */
  bare?: boolean;
  /** Its own idea of the next number for the buttons and arrows. */
  onStep?: (direction: 1 | -1) => number;
  disabled?: boolean;
  className?: string;
}

/**
 * A number to type or step. Enter or leaving it keeps what was typed, within
 * the limits; the arrows step, ten at a time with Shift; Esc gives up.
 */
export function NumberField({
  value, onChange, label, min = -Infinity, max = Infinity, step = 1, placeholder, bare = false, onStep, disabled, className = "",
}: NumberFieldProps) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const current = useRef(value);
  current.current = value;
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const decimals = String(step).split(".")[1]?.length ?? 0;
  const keep = (next: number) => {
    const kept = Number(Math.min(max, Math.max(min, next)).toFixed(decimals));
    if (kept !== current.current) onChange(kept);
    current.current = kept;
  };
  const move = (direction: 1 | -1, times = 1) => keep(onStep && times === 1 ? onStep(direction) : current.current + direction * step * times);
  const commit = () => {
    const typed = Number(text?.trim().replace(",", "."));
    if (text?.trim() && Number.isFinite(typed)) keep(typed);
    setText(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
      event.currentTarget.select();
    } else if (event.key === "Escape" && text !== null) {
      event.preventDefault();
      event.stopPropagation();
      setText(null);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      setText(null);
      move(event.key === "ArrowUp" ? 1 : -1, event.shiftKey ? 10 : 1);
    }
  };

  const input = (
    <input
      type="text"
      inputMode={decimals > 0 ? "decimal" : "numeric"}
      role="spinbutton"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={Number.isFinite(min) ? min : undefined}
      aria-valuemax={Number.isFinite(max) ? max : undefined}
      disabled={disabled}
      autoComplete="off"
      value={text ?? placeholder ?? String(value)}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(event.target.value.replace(/[^\d.,-]/g, ""))}
      onBlur={commit}
      onKeyDown={onKeyDown}
      className={bare
        ? `h-7 w-10 flex-shrink-0 rounded-sm border border-transparent bg-transparent text-center text-xs tabular-nums text-foreground outline-none transition-colors hover:border-border focus:border-border-strong focus:bg-background ${className}`
        : "h-full min-w-0 flex-1 bg-transparent text-center text-xs tabular-nums text-foreground outline-none"}
    />
  );
  if (bare) return input;

  const hold = (direction: 1 | -1) => {
    window.clearTimeout(timer.current);
    move(direction);
    const again = () => {
      move(direction);
      timer.current = window.setTimeout(again, REPEAT_EVERY_MS);
    };
    timer.current = window.setTimeout(again, REPEAT_AFTER_MS);
  };
  const release = () => window.clearTimeout(timer.current);
  const button = (direction: 1 | -1) => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`${label}: ${t(direction === 1 ? "common:actions.increase" : "common:actions.decrease")}`}
      disabled={disabled || (direction === 1 ? value >= max : value <= min)}
      onPointerDown={(event) => event.button === 0 && hold(direction)}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onClick={(event) => {
        // From the keyboard or a screen reader: the pointer already counted.
        if (event.detail === 0) move(direction);
      }}
      className="grid h-full w-8 flex-shrink-0 place-items-center text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
    >
      {direction === 1 ? <Plus size={13} /> : <Minus size={13} />}
    </button>
  );
  return (
    <div className={`flex h-8 items-center overflow-hidden rounded-md border border-border bg-surface transition-colors focus-within:border-border-strong hover:border-border-strong ${className}`}>
      {button(-1)}
      {input}
      {button(1)}
    </div>
  );
}
