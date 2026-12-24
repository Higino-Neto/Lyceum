import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import PanelResizeHandle from "../../../../components/ui/PanelResizeHandle";
import { useResizablePanel } from "../../../../hooks/useResizablePanel";
import { ToolbarButton } from "../browser/ToolbarButton";

const MIN_WIDTH = 280;
const MAX_WIDTH = 560;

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
  const { width, isResizing, startResize, handleKeyDown } = useResizablePanel({
    storageKey: "lyceum:reader-side-panel-width",
    defaultWidth: 308,
    minWidth: MIN_WIDTH,
    maxWidth: MAX_WIDTH,
    edge: "left",
    onCollapse: onClose,
  });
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
      className="lyceum-panel-in-right relative z-30 flex h-full max-w-full flex-shrink-0 flex-col border-l border-border bg-surface outline-none @max-[820px]:absolute @max-[820px]:inset-y-0 @max-[820px]:right-0 @max-[820px]:shadow-2xl"
      style={{ width }}
    >
      <PanelResizeHandle edge="left" label={t("pdf:look.resize")} width={width} minWidth={MIN_WIDTH} maxWidth={MAX_WIDTH} isResizing={isResizing} onPointerDown={startResize} onKeyDown={handleKeyDown} />
      <header className="flex h-11 flex-shrink-0 items-center gap-0.5 border-b border-border pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{title}</h2>
        {actions}
        <ToolbarButton label={t("common:actions.close")} onClick={onClose}><X size={16} /></ToolbarButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </aside>
  );
}
