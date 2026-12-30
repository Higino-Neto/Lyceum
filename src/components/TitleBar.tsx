import { Check } from "lucide-react";
import WindowControls from "./WindowControls";
import { useEffect, useState, useCallback } from "react";

import { useTranslation } from "../i18n";

interface TitleBarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  autoHideEnabled: boolean;
  autoHideOverlay: boolean;
  /** Shown over the page with the hidden bars of the reader, whatever the panels do. */
  withReader?: boolean;
  onAutoHideToggle: (enabled: boolean) => void;
  onAutoHideOverlayToggle: (enabled: boolean) => void;
  /** Null while the session is still being read. */
  isLoggedIn: boolean | null;
  panelsVisible: boolean;
  onShowPanels: () => void;
  onHidePanels: () => void;
}

export default function TitleBar({
  collapsed,
  onToggleCollapse,
  autoHideEnabled,
  autoHideOverlay,
  withReader = false,
  onAutoHideToggle,
  onAutoHideOverlayToggle,
  panelsVisible,
  isLoggedIn,
  onShowPanels,
  onHidePanels,
}: TitleBarProps) {
  const { t } = useTranslation();
  const [showContextMenu, setShowContextMenu] = useState(false);
  const [contextMenuPos, setContextMenuPos] = useState({ x: 0, y: 0 });

  const handleContextMenuClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setShowContextMenu(true);
  }, []);

  const handleToggleAutoHide = useCallback(() => {
    onAutoHideToggle(!autoHideEnabled);
    setShowContextMenu(false);
  }, [autoHideEnabled, onAutoHideToggle]);

  const handleToggleAutoHideOverlay = useCallback(() => {
    onAutoHideOverlayToggle(!autoHideOverlay);
    setShowContextMenu(false);
  }, [autoHideOverlay, onAutoHideOverlayToggle]);

  useEffect(() => {
    const handleClickOutside = () => setShowContextMenu(false);
    if (showContextMenu) {
      document.addEventListener("click", handleClickOutside);
      return () => document.removeEventListener("click", handleClickOutside);
    }
  }, [showContextMenu]);

  const isOverlayMode = withReader || (autoHideEnabled && autoHideOverlay);
  const isHidden = autoHideEnabled && !panelsVisible && !withReader;
  const titleBarHeight = isHidden && !autoHideOverlay ? "h-0 overflow-hidden" : "h-10";
  const titleBarPosition = isOverlayMode
    ? "absolute left-0 right-0 top-0 z-50 border-b border-border-strong bg-overlay shadow-2xl shadow-shadow backdrop-blur"
    : "bg-chrome";
  const titleBarVisibility = isOverlayMode && isHidden
    ? "pointer-events-none -translate-y-14 opacity-0"
    : "translate-y-0 opacity-100";
  const titleBarClasses = `flex items-center justify-between select-none transition-[height,opacity,transform] duration-200 ease-out ${titleBarHeight} ${titleBarPosition} ${titleBarVisibility}`;

  return (
    <>
      <div
        className={titleBarClasses}
        data-window-bar
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        onMouseEnter={withReader ? undefined : onShowPanels}
        onMouseLeave={onHidePanels}
      >
        <div
          className="flex items-center h-full"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <button
            onClick={onToggleCollapse}
            onContextMenu={handleContextMenuClick}
            title={t("navigation:titleBar.menu")}
            aria-label={t("navigation:titleBar.menu")}
            aria-expanded={!collapsed}
            className="h-full px-4 flex items-center justify-center text-foreground-muted hover:text-foreground cursor-pointer"
          >
            <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" draggable={false} className="h-5 w-5" />
          </button>

          <span className="text-foreground-muted text-lg font-semibold tracking-wider ml-2">
            Lyceum
          </span>
          {!isLoggedIn && (
            <span className="text-foreground-muted text-lg font-semibold tracking-wider ml-2">
              ({t("common:app.offline")})
            </span>
          )
          }
        </div>

        <WindowControls />
      </div>

      {showContextMenu && (
        <div
          className="fixed z-[70] min-w-52 overflow-hidden rounded-md border border-border-strong bg-surface-muted py-1 shadow-2xl shadow-shadow backdrop-blur"
          style={{ left: contextMenuPos.x, top: contextMenuPos.y }}
        >
          <button
            onClick={handleToggleAutoHide}
            className="w-full px-4 py-2 text-left text-foreground hover:bg-surface-muted flex items-center gap-2"
          >
            {autoHideEnabled && <Check size={14} />}
            {t("navigation:titleBar.autoHide")}{" "}
            {autoHideEnabled ? t("navigation:titleBar.autoHideEnabled") : ""}
          </button>
          {autoHideEnabled && (
            <button
              onClick={handleToggleAutoHideOverlay}
              className="w-full px-4 py-2 text-left text-foreground hover:bg-surface-muted flex items-center gap-2"
            >
              {autoHideOverlay && <Check size={14} />}
              {t("navigation:titleBar.overlay")}{" "}
              {autoHideOverlay ? t("navigation:titleBar.overlayEnabled") : ""}
            </button>
          )}
        </div>
      )}
    </>
  );
}
