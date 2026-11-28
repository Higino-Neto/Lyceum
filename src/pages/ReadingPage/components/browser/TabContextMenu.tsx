import { useEffect, useRef } from "react";
import { Columns2, ExternalLink, PanelLeftClose, X, XSquare } from "lucide-react";
import { useTranslation } from "../../../../i18n";

interface TabContextMenuProps {
  x: number;
  y: number;
  isSplit: boolean;
  canSplit: boolean;
  canDetach: boolean;
  canCloseOthers: boolean;
  onSplit: () => void;
  onUnsplit: () => void;
  onDetach: () => void;
  onClose: () => void;
  onCloseOthers: () => void;
  onDismiss: () => void;
}

const itemClass =
  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-border-strong focus-visible:bg-border-strong focus-visible:outline-none";

/** Right-click menu of a reading tab. Flat, like the library menus. */
export default function TabContextMenu({
  x, y, isSplit, canSplit, canDetach, canCloseOthers,
  onSplit, onUnsplit, onDetach, onClose, onCloseOthers, onDismiss,
}: TabContextMenuProps) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const left = Math.min(x, window.innerWidth - 232);
  const top = Math.min(y, window.innerHeight - 200);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>("button")?.focus();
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

  const run = (action: () => void) => () => {
    onDismiss();
    action();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[80] min-w-[220px] rounded-sm border border-border-strong bg-surface-muted py-1"
      style={{ left, top }}
    >
      {isSplit ? (
        <button type="button" role="menuitem" onClick={run(onUnsplit)} className={itemClass}>
          <PanelLeftClose size={14} />
          {t("tabs:menu.unsplit")}
        </button>
      ) : canSplit && (
        <button type="button" role="menuitem" onClick={run(onSplit)} className={itemClass}>
          <Columns2 size={14} />
          {t("tabs:menu.split")}
        </button>
      )}
      {canDetach && (
        <button type="button" role="menuitem" onClick={run(onDetach)} className={itemClass}>
          <ExternalLink size={14} />
          {t("tabs:menu.newWindow")}
        </button>
      )}
      <div className="my-1 border-t border-border-strong" />
      <button type="button" role="menuitem" onClick={run(onClose)} className={itemClass}>
        <X size={14} />
        {t("tabs:menu.close")}
      </button>
      {canCloseOthers && (
        <button type="button" role="menuitem" onClick={run(onCloseOthers)} className={itemClass}>
          <XSquare size={14} />
          {t("tabs:menu.closeOthers")}
        </button>
      )}
    </div>
  );
}
