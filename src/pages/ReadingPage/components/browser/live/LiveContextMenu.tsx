import { useEffect, useRef, type ReactNode } from "react";

export interface LiveContextMenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

interface LiveContextMenuProps {
  x: number;
  y: number;
  items: LiveContextMenuItem[];
  onDismiss: () => void;
}

const itemClass =
  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-border-strong focus-visible:bg-border-strong focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40";

/** Right-click menu of a live page (same look as the tab menu). */
export function LiveContextMenu({ x, y, items, onDismiss }: LiveContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const left = Math.max(4, Math.min(x, window.innerWidth - 252));
  const top = Math.max(4, Math.min(y, window.innerHeight - (items.length * 32 + 16)));

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    const dismissOnOutside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onDismiss();
    };
    const dismissOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener("pointerdown", dismissOnOutside, true);
    window.addEventListener("keydown", dismissOnKey, true);
    window.addEventListener("blur", onDismiss);
    return () => {
      window.removeEventListener("pointerdown", dismissOnOutside, true);
      window.removeEventListener("keydown", dismissOnKey, true);
      window.removeEventListener("blur", onDismiss);
    };
  }, [onDismiss]);

  return (
    <div ref={menuRef} role="menu" className="fixed z-[80] min-w-[240px] rounded-sm border border-border-strong bg-surface-muted py-1" style={{ left, top }}>
      {items.map((item) => (item.id.startsWith("separator") ? (
        <div key={item.id} className="my-1 border-t border-border-strong" />
      ) : (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            onDismiss();
            item.onSelect();
          }}
          className={itemClass}
        >
          {item.icon}
          {item.label}
        </button>
      )))}
    </div>
  );
}
