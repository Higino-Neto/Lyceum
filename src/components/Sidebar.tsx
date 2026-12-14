import {
  BookOpenText,
  Home,
  LibraryBig,
  NotebookPen,
  LogIn,
  LogOut,
  Search,
  Settings,
  UserCircle,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FileConvert, PageBuilder } from "./icons/appIcons";
import { openWhatsNew } from "../features/whats-new/whatsNewEvents";
import { openCommandPalette } from "../features/search/commandPaletteEvents";
import SidebarItem from "./SidebarItem";
import { useRouteState } from "../hooks/useRouteState";
import { useAppSettings } from "../contexts/AppSettingsContext";
import { useTranslation } from "../i18n";
import { getRouteLabel } from "../navigation/routes";

const SIDEBAR_MIN_EXPANDED_WIDTH = 168;
const SIDEBAR_MAX_EXPANDED_WIDTH = 260;

interface SidebarProps {
  collapsed: boolean;
  autoHideEnabled: boolean;
  autoHideOverlay: boolean;
  panelsVisible: boolean;
  onShowPanels: () => void;
  onHidePanels: () => void;
  settingsOpen?: boolean;
  conversionOpen?: boolean;
  onOpenSettings?: () => void;
  onOpenConversion?: () => void;
  onOpenAccountSettings?: () => void;
  onSignOut?: () => void;
  isLoggedIn?: boolean;
  userEmail?: string | null;
  friendRequestCount?: number;
}

export default function Sidebar({
  collapsed,
  autoHideEnabled,
  autoHideOverlay,
  panelsVisible,
  onShowPanels,
  onHidePanels,
  settingsOpen = false,
  conversionOpen = false,
  onOpenSettings,
  onOpenConversion,
  onOpenAccountSettings,
  onSignOut,
  isLoggedIn = true,
  userEmail,
  friendRequestCount = 0,
}: SidebarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { settings } = useAppSettings();
  const { t, i18n } = useTranslation();
  const routeLabel = (id: Parameters<typeof getRouteLabel>[0]) => getRouteLabel(id, t);

  useRouteState();

  // Expanded width follows the longest label, so longer languages (French,
  // German) never cut a route name; 168px is the minimum.
  const asideRef = useRef<HTMLElement | null>(null);
  const [expandedWidth, setExpandedWidth] = useState(SIDEBAR_MIN_EXPANDED_WIDTH);
  useLayoutEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    let widest = 0;
    aside.querySelectorAll<HTMLElement>("[data-sidebar-label]").forEach((label) => {
      widest = Math.max(widest, label.scrollWidth);
    });
    // Row padding (16 + 16), icon (18), gap (12) and room for a badge.
    const needed = Math.ceil(widest + 16 + 18 + 12 + 28);
    setExpandedWidth(Math.min(SIDEBAR_MAX_EXPANDED_WIDTH, Math.max(SIDEBAR_MIN_EXPANDED_WIDTH, needed)));
  }, [i18n.language, isLoggedIn]);

  const isOverlayMode = autoHideEnabled && autoHideOverlay;
  const isHidden = autoHideEnabled && !panelsVisible;
  const sidebarWidth =
    isHidden && !autoHideOverlay
      ? "w-0 overflow-hidden"
      : collapsed
        ? "w-13"
        : "";
  const sidebarPosition = isOverlayMode
    ? "absolute bottom-0 left-0 top-10 z-40 border-r border-border-strong bg-overlay shadow-2xl shadow-shadow backdrop-blur"
    : "bg-surface";
  const sidebarVisibility =
    isOverlayMode && isHidden
      ? "pointer-events-none -translate-x-full opacity-0"
      : "translate-x-0 opacity-100";
  const sidebarClasses = `lyceum-sidebar flex shrink-0 flex-col overflow-x-hidden transition-[width,opacity,transform] duration-200 ease-out ${sidebarWidth} ${sidebarPosition} ${sidebarVisibility}`;

  return (
    <aside
      ref={asideRef}
      className={sidebarClasses}
      style={!collapsed && !(isHidden && !autoHideOverlay) ? { width: expandedWidth } : undefined}
      onMouseEnter={onShowPanels}
      onMouseLeave={onHidePanels}
    >
      <nav className="flex flex-col gap-2 mt-4">
        {isLoggedIn && (
        <SidebarItem
          Icon={Home}
          label={routeLabel("dashboard")}
          active={pathname === "/"}
          onClick={() => navigate("/")}
          collapsed={collapsed}
          routeId="dashboard"
        />
        )}
        <SidebarItem
          Icon={LibraryBig}
          label={routeLabel("library")}
          active={pathname === "/library"}
          onClick={() => navigate("/library")}
          collapsed={collapsed}
          routeId="library"
        />
        <SidebarItem
          Icon={BookOpenText}
          label={routeLabel("reader")}
          active={pathname === "/reading"}
          onClick={() => navigate("/reading")}
          collapsed={collapsed}
          routeId="reader"
        />
        <SidebarItem
          Icon={NotebookPen}
          label={routeLabel("notes")}
          active={pathname === "/notes"}
          onClick={() => navigate("/notes")}
          collapsed={collapsed}
          routeId="notes"
        />
        {settings.betaConversionEnabled && (
          <SidebarItem
            Icon={FileConvert}
            label={routeLabel("conversion")}
            active={conversionOpen}
            onClick={() => onOpenConversion?.()}
            collapsed={collapsed}
            routeId="conversion"
          />
        )}
        {settings.betaConversionEnabled && (
          <SidebarItem
            Icon={PageBuilder}
            label={routeLabel("pdfBuilder")}
            active={pathname === "/pdf-builder"}
            onClick={() => navigate("/pdf-builder")}
            collapsed={collapsed}
            routeId="pdfBuilder"
          />
        )}
      </nav>

      <div className="flex flex-col mt-auto mb-3 text-foreground-subtle text-center">
        <SidebarItem
          Icon={Search}
          label={t("common:palette.open")}
          active={false}
          onClick={openCommandPalette}
          collapsed={collapsed}
        />
        <SidebarItem
          Icon={Settings}
          label={t("navigation:sidebar.settings")}
          active={settingsOpen}
          onClick={() => onOpenSettings?.()}
          collapsed={collapsed}
          badgeCount={friendRequestCount}
        />
        {isLoggedIn ? (
          <>
            <SidebarItem
              Icon={UserCircle}
              label={t("navigation:sidebar.account")}
              active={false}
              onClick={() => onOpenAccountSettings?.()}
              collapsed={collapsed}
            />
            <SidebarItem
              Icon={LogOut}
              label={t("navigation:sidebar.signOut")}
              active={false}
              onClick={() => onSignOut?.()}
              collapsed={collapsed}
            />
            {userEmail && (
              <div
                aria-hidden={collapsed}
                className={`mx-3 mt-1 truncate whitespace-nowrap text-left text-[11px] text-foreground-subtle transition-opacity duration-150 ease-out ${
                  collapsed ? "opacity-0" : "opacity-100 delay-75"
                }`}
              >
                {userEmail}
              </div>
            )}
          </>
        ) : (
          <SidebarItem
            Icon={LogIn}
            label={t("navigation:sidebar.signIn")}
            active={pathname === "/signin"}
            onClick={() => navigate("/signin")}
            collapsed={collapsed}
          />
        )}
        <div className="mt-2 text-xs">
          <button
            type="button"
            onClick={openWhatsNew}
            title={t("common:whatsNew.open")}
            className="rounded px-1.5 py-0.5 transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            v{import.meta.env.VITE_APP_VERSION}
          </button>
        </div>
      </div>
    </aside>
  );
}
