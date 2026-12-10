/* eslint-disable react-refresh/only-export-components */
import { ArrowLeft, Minus, Plus, Search, X, type LucideIcon } from "lucide-react";
import { memo, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { haptic } from "./haptics";

type ButtonVariant = "primary" | "tonal" | "outline" | "ghost" | "danger";

export function Button({ variant = "primary", block, small, icon: Icon, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; block?: boolean; small?: boolean; icon?: LucideIcon }) {
  return (
    <button type="button" className={`m-btn m-btn--${variant} ${block ? "m-btn--block" : ""} ${small ? "m-btn--sm" : ""} ${className}`} {...rest}>
      {Icon && <Icon size={small ? 16 : 18} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function IconButton({ icon: Icon, label, filled, size = 22, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; filled?: boolean; size?: number }) {
  return (
    <button type="button" aria-label={label} title={label} className={`m-icon-btn ${filled ? "m-icon-btn--filled" : ""} ${className}`} {...rest}>
      <Icon size={size} aria-hidden="true" />
    </button>
  );
}

/**
 * Sticky top bar. A hairline appears once the content scrolls under it
 * (observed with an IntersectionObserver sentinel, no scroll listeners).
 */
export function TopAppBar({ title, onBack, backLabel = "Back", actions, large, testId }: { title?: ReactNode; onBack?: () => void; backLabel?: string; actions?: ReactNode; large?: boolean; testId?: string }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div ref={sentinel} aria-hidden="true" style={{ height: 1, marginBottom: -1 }} />
      <header className={`m-appbar ${large ? "m-appbar--large" : ""}`} data-scrolled={scrolled} data-testid={testId}>
        {onBack && <IconButton className="m-appbar-back" icon={ArrowLeft} label={backLabel} onClick={onBack} />}
        <h1 className={`m-appbar-title ${large ? "" : "m-title"}`}>{title}</h1>
        {actions}
      </header>
    </>
  );
}

export function ListItem({ icon: Icon, title, subtitle, trailing, onClick, testId, disabled }: { icon?: LucideIcon; title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?: () => void; testId?: string; disabled?: boolean }) {
  const content = (
    <>
      {Icon && <span className="m-list-item-icon"><Icon size={19} aria-hidden="true" /></span>}
      <span className="m-list-item-body">
        <span className="m-list-item-title block">{title}</span>
        {subtitle && <span className="m-list-item-sub block">{subtitle}</span>}
      </span>
      {trailing}
    </>
  );
  return onClick
    ? <button type="button" className="m-list-item" onClick={onClick} data-testid={testId} disabled={disabled}>{content}</button>
    : <div className="m-list-item" data-testid={testId}>{content}</div>;
}

export function SegmentedControl<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void; label: string }) {
  return (
    <div className="m-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => { haptic("selection"); onChange(option.value); }}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ selected, children, onClick, icon: Icon, testId }: { selected?: boolean; children: ReactNode; onClick?: () => void; icon?: LucideIcon; testId?: string }) {
  return (
    <button type="button" className="m-chip" aria-pressed={Boolean(selected)} onClick={() => { haptic("selection"); onClick?.(); }} data-testid={testId}>
      {Icon && <Icon size={15} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Stepper({ value, onChange, min = 0, max = 9999, step = 1, label, unit }: { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; label: string; unit?: string }) {
  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next)));
  const holdRef = useRef<number | null>(null);
  const stop = () => { if (holdRef.current) window.clearInterval(holdRef.current); holdRef.current = null; };
  const startHold = (delta: number) => {
    stop();
    let current = value;
    holdRef.current = window.setInterval(() => { current = clamp(current + delta); onChange(current); }, 120);
  };
  useEffect(() => stop, []);
  return (
    <div className="m-stepper" role="group" aria-label={label}>
      <button type="button" className="m-stepper-btn" aria-label={`${label} −`} onClick={() => { haptic("light"); onChange(clamp(value - step)); }} onContextMenu={(event) => { event.preventDefault(); startHold(-step); }} onPointerUp={stop} onPointerLeave={stop}>
        <Minus size={22} />
      </button>
      <div className="flex flex-col items-center">
        <input
          className="m-stepper-value"
          inputMode="numeric"
          aria-label={label}
          value={String(value)}
          onChange={(event) => { const parsed = Number(event.target.value.replace(/\D/g, "")); onChange(clamp(Number.isFinite(parsed) ? parsed : min)); }}
          onFocus={(event) => event.target.select()}
        />
        {unit && <span className="m-caption">{unit}</span>}
      </div>
      <button type="button" className="m-stepper-btn" aria-label={`${label} +`} onClick={() => { haptic("light"); onChange(clamp(value + step)); }} onContextMenu={(event) => { event.preventDefault(); startHold(step); }} onPointerUp={stop} onPointerLeave={stop}>
        <Plus size={22} />
      </button>
    </div>
  );
}

export function SearchBar({ value, onChange, placeholder, clearLabel = "Clear", autoFocus, testId }: { value: string; onChange: (value: string) => void; placeholder: string; clearLabel?: string; autoFocus?: boolean; testId?: string }) {
  return (
    <div className="m-search">
      <Search size={19} className="m-search-icon" aria-hidden="true" />
      <input type="search" enterKeyHint="search" value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} data-testid={testId} />
      {value && <IconButton className="m-search-clear" icon={X} label={clearLabel} size={18} onClick={() => onChange("")} />}
    </div>
  );
}

export const ProgressRing = memo(function ProgressRing({ value, size = 64, stroke = 6, children, label }: { value: number; size?: number; stroke?: number; children?: ReactNode; label?: string }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, value));
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--surface-muted)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--primary)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - clamped)} style={{ transition: "stroke-dashoffset 400ms ease" }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  );
});

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const clamped = Math.min(1, Math.max(0, value));
  return (
    <div className="m-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)}>
      <span style={{ transform: `scaleX(${clamped})` }} />
    </div>
  );
}

export function Skeleton({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={`m-skeleton ${className}`} style={style} aria-hidden="true" />;
}

export function EmptyState({ icon: Icon, title, body, action, testId }: { icon: LucideIcon; title: string; body?: string; action?: ReactNode; testId?: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center" data-testid={testId}>
      <div className="grid h-16 w-16 place-items-center rounded-[22px] bg-primary-muted text-primary">
        <Icon size={30} aria-hidden="true" />
      </div>
      <h2 className="m-title mt-5">{title}</h2>
      {body && <p className="m-body mt-2 max-w-[320px] text-foreground-muted">{body}</p>}
      {action && <div className="mt-6 flex flex-col items-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ title, body, retryLabel, onRetry }: { title: string; body?: string; retryLabel?: string; onRetry?: () => void }) {
  return (
    <div className="m-card m-card--pad flex flex-col items-start gap-3" role="alert">
      <div>
        <p className="m-subtitle">{title}</p>
        {body && <p className="m-caption mt-1">{body}</p>}
      </div>
      {onRetry && <Button variant="tonal" small onClick={onRetry}>{retryLabel}</Button>}
    </div>
  );
}

export function Fab({ icon: Icon, label, extended, onClick, testId }: { icon: LucideIcon; label: string; extended?: boolean; onClick: () => void; testId?: string }) {
  return (
    <button type="button" className={`m-fab ${extended ? "" : "m-fab--icon"}`} aria-label={label} onClick={() => { haptic("light"); onClick(); }} data-testid={testId}>
      <Icon size={22} aria-hidden="true" />
      {extended && <span>{label}</span>}
    </button>
  );
}

export function SectionHeader({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className="m-section-head">
      <h2 className="m-subtitle">{title}</h2>
      {action}
    </div>
  );
}
