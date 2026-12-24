import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import { ToolbarButton } from "../browser/ToolbarButton";

interface ReaderSidePanelProps {
  title: string;
  /** Before the close button. */
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

/** Docked at the right of the pages; over them when the pane is narrow. */
export function ReaderSidePanel({ title, actions, onClose, children }: ReaderSidePanelProps) {
  const { t } = useTranslation();
  const panel = useRef<HTMLElement | null>(null);
  useEffect(() => {
    // Not into view, which would scroll the reader itself.
    panel.current?.focus({ preventScroll: true });
  }, []);
  return (
    <aside
      ref={panel}
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
      className="lyceum-panel-in-right z-30 flex h-full w-[308px] max-w-full flex-shrink-0 flex-col border-l border-border bg-surface outline-none @max-[820px]:absolute @max-[820px]:inset-y-0 @max-[820px]:right-0 @max-[820px]:shadow-2xl"
    >
      <header className="flex h-11 flex-shrink-0 items-center gap-0.5 border-b border-border pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{title}</h2>
        {actions}
        <ToolbarButton label={t("common:actions.close")} onClick={onClose}><X size={16} /></ToolbarButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </aside>
  );
}
