import { useEffect, useRef, useState } from "react";
import { MoreHorizontal, Pin, PinOff } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import { isPinned, type ToolbarAction } from "./toolbarActions";

interface ToolbarOverflowProps {
  actions: ToolbarAction[];
  pins: Record<string, boolean>;
  onPin: (id: string, pinned: boolean) => void;
}

/** "⋯" menu with every toolbar action; each row can be pinned to the toolbar. */
export function ToolbarOverflow({ actions, pins, onPin }: ToolbarOverflowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", () => setOpen(false), { once: true });
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={t("tabs:toolbar.more")}
        aria-label={t("tabs:toolbar.more")}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${open ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-9 z-[80] w-72 rounded-md border border-border-strong bg-surface py-1 shadow-xl">
          {actions.map((action) => {
            const pinned = isPinned(action, pins);
            return (
              <div key={action.id} className="group flex items-center gap-1 px-1">
                {action.menuRow ?? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={action.disabled}
                    onClick={() => {
                      setOpen(false);
                      action.onClick?.();
                    }}
                    className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm transition-colors disabled:opacity-40 ${action.active ? "text-primary" : "text-foreground"} hover:bg-surface-muted`}
                  >
                    <span className="flex w-4 flex-shrink-0 justify-center">{action.icon}</span>
                    <span className="truncate">{action.label}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onPin(action.id, !pinned)}
                  title={pinned ? t("tabs:toolbar.unpin") : t("tabs:toolbar.pin")}
                  aria-label={`${pinned ? t("tabs:toolbar.unpin") : t("tabs:toolbar.pin")}: ${action.label}`}
                  aria-pressed={pinned}
                  className={`grid h-7 w-7 flex-shrink-0 place-items-center rounded-sm transition-colors hover:bg-surface-muted ${pinned ? "text-primary" : "text-foreground-subtle opacity-60 group-hover:opacity-100"}`}
                >
                  {pinned ? <Pin size={13} /> : <PinOff size={13} />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
