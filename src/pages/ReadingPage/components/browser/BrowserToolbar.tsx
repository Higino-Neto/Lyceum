import { forwardRef, useCallback, useState } from "react";
import { ArrowLeft, ArrowRight, Columns2, Maximize2, Minimize2, NotebookPen, PanelLeftClose, PanelTopClose, PanelTopOpen } from "lucide-react";
import { useReadersWithBar } from "../../../../features/reader-tabs/readerChrome";
import { useNotebookControls } from "../../../../features/notes/useNotebookControls";
import { useTabContext } from "../../../../contexts/TabContext";
import { useFittingCount } from "../../../../hooks/useFittingCount";
import { useTranslation } from "../../../../i18n";
import type { DocumentTab } from "../../../../types/DocumentTab";
import Omnibox, { type OmniboxHandle } from "./Omnibox";
import { navigateLiveHistory, useWebTabEntry } from "./live/liveSupport";
import { useWebTabActions } from "./live/WebTabToolbar";
import { ToolbarButton } from "./ToolbarButton";
import { ToolbarOverflow } from "./ToolbarOverflow";
import { isPinned, loadToolbarPins, saveToolbarPins, type ToolbarAction } from "./toolbarActions";

export { ToolbarButton } from "./ToolbarButton";

interface BrowserToolbarProps {
  /** The tab strip and toolbar hide until the pointer reaches the top edge. */
  autoHide: boolean;
  fullscreen: boolean;
  canFocus: boolean;
  onToggleAutoHide: () => void;
  onToggleFullscreen: () => void;
  onOpenFile: () => void;
  /** Active web tab, whose page actions join the toolbar. */
  webTab: DocumentTab | null;
}

/**
 * Navigation row under the tabs: history, omnibox and view controls. Only the
 * pinned actions take room here; the "⋯" menu has all of them and lets the
 * reader choose what stays visible.
 */
const BrowserToolbar = forwardRef<OmniboxHandle, BrowserToolbarProps>(function BrowserToolbar(
  { autoHide, fullscreen, canFocus, onToggleAutoHide, onToggleFullscreen, onOpenFile, webTab },
  omniboxRef,
) {
  const { t } = useTranslation();
  const { scope, activeTab, activeSplit, tabs, goBack, goForward, toggleSplit } = useTabContext();
  const { notebookVisible, toggleNotebook } = useNotebookControls();
  const readersWithBar = useReadersWithBar();
  const canSplit = Boolean(activeTab) && (tabs.length > 1 || activeTab?.kind !== "newtab");
  // A live page's own history comes first, then the tab's.
  const webEntry = useWebTabEntry(activeTab?.kind === "web" ? activeTab.id : null);
  const live = webEntry?.mode === "live" ? webEntry.live : null;
  const canGoBack = Boolean(live?.canGoBack || activeTab?.back.length);
  const canGoForward = Boolean(live?.canGoForward || activeTab?.forward.length);
  const web = useWebTabActions(webTab);
  const [pins, setPins] = useState(() => loadToolbarPins());
  const pin = useCallback((id: string, pinned: boolean) => {
    setPins((current) => {
      const next = { ...current, [id]: pinned };
      saveToolbarPins(next);
      return next;
    });
  }, []);

  const actions: ToolbarAction[] = [...web.actions];
  // The Lyceum Reader has the Caderno in its own bar.
  const shownIds = activeSplit ? [activeSplit.leftId, activeSplit.rightId] : [activeTab?.id];
  const inReaderBar = tabs.some((tab) => shownIds.includes(tab.id) && readersWithBar.has(tab.fileHash));
  if (scope !== "preview" && !inReaderBar) {
    actions.push({
      id: "notebook",
      label: `${notebookVisible ? t("notes:notebook.close") : t("notes:notebook.open")} (Ctrl+Shift+N)`,
      icon: <NotebookPen size={16} />,
      active: notebookVisible,
      onClick: toggleNotebook,
      pinnedByDefault: true,
    });
  }
  actions.push({
    id: "split",
    label: activeSplit ? t("tabs:toolbar.unsplit") : t("tabs:toolbar.split"),
    icon: activeSplit ? <PanelLeftClose size={16} /> : <Columns2 size={16} />,
    active: Boolean(activeSplit),
    disabled: !canSplit,
    onClick: toggleSplit,
    pinnedByDefault: false,
  });
  if (canFocus) {
    actions.push(
      {
        id: "auto-hide",
        label: autoHide ? t("tabs:toolbar.showChrome") : t("tabs:toolbar.autoHide"),
        icon: autoHide ? <PanelTopOpen size={16} /> : <PanelTopClose size={16} />,
        active: autoHide,
        onClick: onToggleAutoHide,
        pinnedByDefault: true,
      },
      {
        id: "fullscreen",
        label: fullscreen ? t("tabs:toolbar.exitFullscreen") : t("tabs:toolbar.fullscreen"),
        icon: fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />,
        active: fullscreen,
        onClick: onToggleFullscreen,
        pinnedByDefault: false,
      },
    );
  }

  const pinned = actions.filter((action) => isPinned(action, pins));
  // What does not fit is still in "⋯", which has every action.
  const [row, fitting] = useFittingCount<HTMLDivElement>(pinned.map((action) => action.id).join());

  return (
    <div className="flex h-11 items-center gap-1 bg-surface px-2">
      <ToolbarButton label={t("tabs:toolbar.back")} disabled={!canGoBack} onClick={() => activeTab && !navigateLiveHistory(activeTab.id, "back") && goBack(activeTab.id)}>
        <ArrowLeft size={16} />
      </ToolbarButton>
      <ToolbarButton label={t("tabs:toolbar.forward")} disabled={!canGoForward} onClick={() => activeTab && !navigateLiveHistory(activeTab.id, "forward") && goForward(activeTab.id)}>
        <ArrowRight size={16} />
      </ToolbarButton>

      <div className="mx-1 flex min-w-36 flex-1">
        <Omnibox ref={omniboxRef} tab={activeTab} onOpenFile={onOpenFile} />
      </div>

      {web.modeSwitch}

      <div ref={row} className="flex h-8 min-w-0 flex-wrap justify-end gap-x-1 overflow-hidden">
      {pinned.map((action, index) => (
        <span key={action.id} className={`flex ${index < fitting ? "" : "invisible"}`}>
          {action.inline ?? (
            <ToolbarButton label={action.label} active={action.active} disabled={action.disabled} onClick={() => action.onClick?.()}>
              {action.icon}
            </ToolbarButton>
          )}
        </span>
      ))}
      </div>

      <ToolbarOverflow actions={actions} pins={pins} onPin={pin} />
    </div>
  );
});

export default BrowserToolbar;
