import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, MoreHorizontal } from "lucide-react";

export interface MoreMenuAction {
  id: string;
  title: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Makes it a choice that is on or off. */
  checked?: boolean;
}

interface MoreMenuProps {
  actions: MoreMenuAction[];
  label: string;
  buttonClassName: string;
  iconSize?: number;
  /** Shown in the button instead of "⋯". */
  children?: ReactNode;
}

const ROW_HEIGHT = 32;

/** "⋯" button with the actions that should not be one click away. */
export default function MoreMenu({ actions, label, buttonClassName, iconSize = 14, children }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      // Near an edge the menu grows to the other side, so it stays on screen.
      const vertical = rect.bottom + actions.length * ROW_HEIGHT + 16 > window.innerHeight && rect.top > window.innerHeight / 2
        ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 };
      setPosition({ ...vertical, ...(rect.left > window.innerWidth / 2 ? { right: window.innerWidth - rect.right } : { left: rect.left }) });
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
      <button ref={buttonRef} type="button" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); toggle(); }} className={buttonClassName}>
        {children ?? <MoreHorizontal size={iconSize} />}
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="fixed z-[200] min-w-48 overflow-hidden rounded-sm border border-border bg-overlay py-1 shadow-lg"
          style={position}
          // Drawn in the body, but React still sends its clicks to the card or row around the button.
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              role={action.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={action.checked}
              disabled={action.disabled}
              onClick={() => {
                setOpen(false);
                action.onClick();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs text-foreground hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="text-foreground-subtle">{action.icon}</span>
              <span className="min-w-0 flex-1 truncate">{action.title}</span>
              {action.checked && <Check size={13} className="shrink-0 text-primary" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
