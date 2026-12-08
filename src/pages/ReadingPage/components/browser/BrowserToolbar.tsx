import { forwardRef, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Columns2, Maximize2, Minimize2, NotebookPen, PanelLeftClose } from "lucide-react";
import { useNotebookControls } from "../../../../features/notes/useNotebookControls";
import { useTabContext } from "../../../../contexts/TabContext";
import { useTranslation } from "../../../../i18n";
import Omnibox, { type OmniboxHandle } from "./Omnibox";
import { navigateLiveHistory, useWebTabEntry } from "./live/liveSupport";

interface BrowserToolbarProps {
  focusMode: boolean;
  canFocus: boolean;
  onToggleFocus: () => void;
  onOpenFile: () => void;
  /** Extra actions of the active tab (e.g. "Save to library" for articles). */
  trailing?: ReactNode;
}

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

/** Navigation row under the tabs: history, omnibox and view controls. */
const BrowserToolbar = forwardRef<OmniboxHandle, BrowserToolbarProps>(function BrowserToolbar(
  { focusMode, canFocus, onToggleFocus, onOpenFile, trailing },
  omniboxRef,
) {
  const { t } = useTranslation();
  const { scope, activeTab, activeSplit, tabs, goBack, goForward, toggleSplit } = useTabContext();
  const { notebookVisible, toggleNotebook } = useNotebookControls();
  const canSplit = Boolean(activeTab) && (tabs.length > 1 || activeTab?.kind !== "newtab");
  // A live page's own history comes first, then the tab's.
  const webEntry = useWebTabEntry(activeTab?.kind === "web" ? activeTab.id : null);
  const live = webEntry?.mode === "live" ? webEntry.live : null;
  const canGoBack = Boolean(live?.canGoBack || activeTab?.back.length);
  const canGoForward = Boolean(live?.canGoForward || activeTab?.forward.length);

  return (
    <div className="flex h-11 items-center gap-1 bg-surface px-2">
      <ToolbarButton label={t("tabs:toolbar.back")} disabled={!canGoBack} onClick={() => activeTab && !navigateLiveHistory(activeTab.id, "back") && goBack(activeTab.id)}>
        <ArrowLeft size={16} />
      </ToolbarButton>
      <ToolbarButton label={t("tabs:toolbar.forward")} disabled={!canGoForward} onClick={() => activeTab && !navigateLiveHistory(activeTab.id, "forward") && goForward(activeTab.id)}>
        <ArrowRight size={16} />
      </ToolbarButton>

      <div className="mx-1 flex min-w-0 flex-1">
        <Omnibox ref={omniboxRef} tab={activeTab} onOpenFile={onOpenFile} />
      </div>

      {trailing}

      {scope !== "preview" && (
        <ToolbarButton
          label={`${notebookVisible ? t("notes:notebook.close") : t("notes:notebook.open")} (Ctrl+Shift+N)`}
          active={notebookVisible}
          onClick={toggleNotebook}
        >
          <NotebookPen size={16} />
        </ToolbarButton>
      )}

      <ToolbarButton
        label={activeSplit ? t("tabs:toolbar.unsplit") : t("tabs:toolbar.split")}
        disabled={!canSplit}
        active={Boolean(activeSplit)}
        onClick={toggleSplit}
      >
        {activeSplit ? <PanelLeftClose size={16} /> : <Columns2 size={16} />}
      </ToolbarButton>
      {canFocus && (
        <ToolbarButton label={focusMode ? t("tabs:toolbar.exitFocus") : t("tabs:toolbar.focus")} onClick={onToggleFocus}>
          {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </ToolbarButton>
      )}
    </div>
  );
});

export default BrowserToolbar;
