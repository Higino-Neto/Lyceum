import type { ReactNode } from "react";

export function ToolbarButton({
  label, onClick, disabled = false, active = false, children,
}: { label: string; onClick: () => void; disabled?: boolean; active?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active || undefined}
      className={[
        "flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-35",
        active ? "bg-primary-muted text-primary" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground",
      ].join(" ")}
    >
      {children}
    </button>
  );
}
