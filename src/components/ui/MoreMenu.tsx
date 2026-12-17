import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";

export interface MoreMenuAction {
  id: string;
  title: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

interface MoreMenuProps {
  actions: MoreMenuAction[];
  label: string;
  buttonClassName: string;
  iconSize?: number;
}

/** "⋯" button with the actions that should not be one click away. */
export default function MoreMenu({ actions, label, buttonClassName, iconSize = 14 }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left?: number; right?: number }>({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const top = rect.bottom + 4;
      // Near the right edge the menu grows to the left, so it stays on screen.
      setPosition(rect.left > window.innerWidth / 2 ? { top, right: window.innerWidth - rect.right } : { top, left: rect.left });
    }
    setOpen((value) => !value);
  };

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button ref={buttonRef} type="button" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle} className={buttonClassName}>
        <MoreHorizontal size={iconSize} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="fixed z-[200] min-w-48 overflow-hidden rounded-sm border border-border bg-overlay py-1 shadow-lg"
          style={position}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={() => {
                setOpen(false);
                action.onClick();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs text-foreground hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="text-foreground-subtle">{action.icon}</span>
              {action.title}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
