import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary";
import "./index.css";
import Sidebar from "./components/Sidebar";
import type { ConversionQueueItem } from "./contexts/ConversionQueueContext";
import ProtectedRoute from "./components/ProtectedRoute";
import TitleBar from "./components/TitleBar";
import type { SettingsTabId } from "./components/settings/SettingsDialog";
import { lazy, Suspense, useEffect, useLayoutEffect, useState, useRef, useCallback } from "react";
import { useAppSettings } from "./contexts/AppSettingsContext";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { ConversionQueueProvider } from "./contexts/ConversionQueueContext";
import { useLocalStorage } from "./hooks/useLocalStorage";
import { usePendingFriendRequestCount } from "./hooks/useFriends";
import ConfirmDialog from "./components/ConfirmDialog";
import WhatsNewDialog from "./features/whats-new/WhatsNewDialog";
import CommandPalette from "./features/search/CommandPalette";
import {
  getDefaultHotkeyBindings,
  getEnabledNavigationRoutes,
  type NavigationRouteId,
} from "./navigation/routes";
import { usePeriodicBackup } from "./features/backup/usePeriodicBackup";
import { useAccountDeviceQueue } from "./features/devices/account/useAccountDevices";
import { useDesktopDeviceSync } from "./features/device-sync/useDesktopDeviceSync";
import { useNavigationBootstrap } from "./features/navigation/useNavigationBootstrap";
import { useTranslation } from "./i18n";
import AppToaster from "./components/AppToaster";
import ZoomIndicator from "./components/ZoomIndicator";
import { resolveLibraryBook } from "./features/library/openLibraryBook";
import { moveBookStorage } from "./features/reader-tabs/bookIdentity";
import { navigateToReader } from "./features/reader-tabs/readerLaunch";
import { isEconomyMode } from "./lib/performanceProfile";

// Pages and rarely opened dialogs load on demand: the startup bundle only has
// to parse the shell and the page actually shown (on slow machines parsing
// the whole app up front cost seconds before the first paint).
const loadReadingPage = () => import("./pages/ReadingPage/ReadingPage");
const loadLibrary = () => import("./pages/Library/Library");
const loadDashboard = () => import("./pages/DashboardPage/DashboardPage");
const Dashboard = lazy(loadDashboard);
const ReadingPage = lazy(loadReadingPage);
const Library = lazy(loadLibrary);
const PdfBuilderPage = lazy(() => import("./pages/PdfBuilder/PdfBuilderPage"));
const NotesPage = lazy(() => import("./pages/Notes/NotesPage"));
const NotesWallPage = lazy(() => import("./pages/Notes/wall/NotesWallPage"));
const SignIn = lazy(() => import("./pages/SignInPage"));
const SignUp = lazy(() => import("./pages/SignUpPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const ReaderWindowPage = lazy(() => import("./pages/ReadingPage/ReaderWindowPage"));
const SettingsDialog = lazy(() => import("./components/settings/SettingsDialog"));
import ShortcutSheet, { OPEN_SHORTCUTS_EVENT } from "./components/ShortcutSheet";
const ConversionDialog = lazy(() =>
  import("./pages/Conversion/ConversionPage").then((module) => ({ default: module.ConversionDialog })),
);

/**
 * Warms page chunks once the first screen is up: the reader first (the heart
 * of the app, often opened right away), then the library and dashboard.
 */
function prefetchMainPages(): () => void {
  // Economy mode: no speculative work; pages load when opened.
  if (isEconomyMode()) return () => undefined;
  let canceled = false;
  const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  const whenIdle = (run: () => void, timeout: number) => {
    if (canceled) return;
    if (idle) idle(run, { timeout });
    else window.setTimeout(run, 0);
  };
  const firstTimer = window.setTimeout(() => whenIdle(() => {
    if (canceled) return;
    void loadReadingPage().catch(() => undefined);
    window.setTimeout(() => whenIdle(() => {
      if (canceled) return;
      void loadLibrary().catch(() => undefined);
      void loadDashboard().catch(() => undefined);
    }, 5000), 2000);
  }, 1500), 300);
  return () => {
    canceled = true;
    window.clearTimeout(firstTimer);
  };
}

const RouteFallback = () => <div className="h-full w-full bg-background" />;
import { setAppBarOverlay, useReaderChromeAutoHide, useReaderChromePeek, useReaderImmersive } from "./features/reader-tabs/readerChrome";

// import React from "react";
// import ReactDOMClient from "react-dom/client";

// if (import.meta.env.DEV) {
//   const { installComponentAtlasRuntime } = await import("@component-atlas/runtime");
//   installComponentAtlasRuntime({
//     react: React,
//     reactDOM: ReactDOMClient,
//   });
// }

const AUTO_HIDE_REVEAL_DELAY_MS = 120;
const AUTO_HIDE_DISMISS_DELAY_MS = 420;
const APP_FRAME_SIZE = 7;
const AUTO_HIDE_TRIGGER_SIZE = 18;
const TITLE_BAR_HEIGHT = 40;
const SIDEBAR_COLLAPSED_WIDTH = 52;
const SIDEBAR_EXPANDED_WIDTH = 168;
function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const { isLoggedIn, signOut: authSignOut, user } = useAuth();
  const { settings, setAutoHideEnabled, setAutoHideOverlay } =
    useAppSettings();
  const [sidebarCollapsed, setSidebarCollapsed] = useLocalStorage(
    "sidebarCollapsed",
    true,
  );
  const [panelsVisible, setPanelsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  useEffect(() => {
    const open = () => setShortcutsOpen(true);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, open);
    return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, open);
  }, []);
  const [conversionOpen, setConversionOpen] = useState(false);
  const [settingsMounted, setSettingsMounted] = useState(false);
  const [conversionMounted, setConversionMounted] = useState(false);
  if (settingsOpen && !settingsMounted) setSettingsMounted(true);
  if (conversionOpen && !conversionMounted) setConversionMounted(true);

  useEffect(() => prefetchMainPages(), []);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    SettingsTabId | undefined
  >();
  const [settingsFriendId, setSettingsFriendId] = useState<string | null>(null);
  const [signOutConfirmationOpen, setSignOutConfirmationOpen] = useState(false);
  const { data: pendingFriendRequestCount = 0 } = usePendingFriendRequestCount(
    isLoggedIn === true,
  );
  const hideTimerRef = useRef<number | null>(null);
  const showDelayTimerRef = useRef<number | null>(null);
  usePeriodicBackup(settings);
  useDesktopDeviceSync(isLoggedIn ? user?.id : null);
  // Undefined until it is known who is here.
  useAccountDeviceQueue(isLoggedIn ? user?.id : isLoggedIn === null ? undefined : null, settings.betaFeatures.accountDevices);
  useNavigationBootstrap({
    isLoggedIn,
    pathname: location.pathname,
    navigate,
  });

  const showAppNavigation = isLoggedIn !== false;
  // Reader focus mode: only the book stays on screen.
  const onReadingRoute = location.pathname === "/reading";
  const immersive = useReaderImmersive() && onReadingRoute;
  // The reader's own tabs live at the top edge. When the app bar would cover
  // them (overlay), that edge belongs to the tabs and the app's bars come from
  // the left edge only. When the tabs hide there too, all of them come together:
  // the app bar, the tabs under it, and the bar of the book under those.
  const readerChromeAutoHide = useReaderChromeAutoHide();
  const readerOwnsTopEdge = onReadingRoute && (settings.autoHideOverlay || readerChromeAutoHide);

  const readerPeek = useReaderChromePeek();
  const barWithReader = readerPeek && onReadingRoute && !immersive && settings.autoHideEnabled && Boolean(window.api?.windowMinimize);
  // Over the page, which would be laid out again if the bar pushed it down.
  const barOverReader = barWithReader && (settings.autoHideOverlay || !panelsVisible);
  useLayoutEffect(() => {
    setAppBarOverlay(barOverReader ? TITLE_BAR_HEIGHT : 0);
    return () => setAppBarOverlay(0);
  }, [barOverReader]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const showPanels = useCallback(() => {
    if (showDelayTimerRef.current) {
      window.clearTimeout(showDelayTimerRef.current);
      showDelayTimerRef.current = null;
    }
    clearHideTimer();
    setPanelsVisible(true);
  }, [clearHideTimer]);

  const hidePanels = useCallback(
    (delay = AUTO_HIDE_DISMISS_DELAY_MS, resetTimer = true) => {
      if (!resetTimer && hideTimerRef.current) {
        return;
      }

      if (resetTimer) {
        clearHideTimer();
      }

      if (settings.autoHideEnabled) {
        hideTimerRef.current = window.setTimeout(() => {
          setPanelsVisible(false);
          hideTimerRef.current = null;
        }, delay);
      }
    },
    [settings.autoHideEnabled, clearHideTimer],
  );

  const showPanelsAfterEdgeIntent = useCallback(() => {
    if (showDelayTimerRef.current || panelsVisible) {
      return;
    }

    showDelayTimerRef.current = window.setTimeout(() => {
      showDelayTimerRef.current = null;
      showPanels();
    }, AUTO_HIDE_REVEAL_DELAY_MS);
  }, [panelsVisible, showPanels]);

  const cancelEdgeIntent = useCallback(() => {
    if (showDelayTimerRef.current) {
      window.clearTimeout(showDelayTimerRef.current);
      showDelayTimerRef.current = null;
    }
  }, []);


  const isElectron =
    typeof window !== "undefined" && window.api?.windowMinimize;

  useEffect(() => {
    if (!isElectron) {
      return;
    }

    if (settings.autoHideEnabled) {
      showPanels();
      hidePanels(1200);
      return;
    }

    showPanels();
  }, [settings.autoHideEnabled, hidePanels, isElectron, showPanels]);

  useEffect(() => {
    if (!settings.autoHideEnabled || !isElectron) {
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const revealEdge = AUTO_HIDE_TRIGGER_SIZE;
      const sidebarWidth = sidebarCollapsed
        ? SIDEBAR_COLLAPSED_WIDTH
        : SIDEBAR_EXPANDED_WIDTH;

      const nearTopEdge = !readerOwnsTopEdge && event.clientY <= revealEdge;
      const nearLeftEdge = event.clientX <= revealEdge;

      if (!panelsVisible) {
        if (nearTopEdge || nearLeftEdge) {
          showPanelsAfterEdgeIntent();
        } else {
          cancelEdgeIntent();
        }
        return;
      }

      // Already shown: the window buttons stay reachable along the bar.
      const insideTitleBar = event.clientY <= APP_FRAME_SIZE + TITLE_BAR_HEIGHT;
      const insideSidebar =
        event.clientX <= APP_FRAME_SIZE + sidebarWidth &&
        event.clientY >= APP_FRAME_SIZE;

      if (insideTitleBar || insideSidebar || nearTopEdge || nearLeftEdge) {
        showPanels();
        return;
      }

      cancelEdgeIntent();
      hidePanels(AUTO_HIDE_DISMISS_DELAY_MS, false);
    };

    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    return () => window.removeEventListener("pointermove", handlePointerMove);
  }, [
    settings.autoHideEnabled,
    cancelEdgeIntent,
    hidePanels,
    isElectron,
    panelsVisible,
    readerOwnsTopEdge,
    showPanels,
    showPanelsAfterEdgeIntent,
    sidebarCollapsed,
  ]);

  useEffect(() => {
    return () => {
      clearHideTimer();
      if (showDelayTimerRef.current) {
        window.clearTimeout(showDelayTimerRef.current);
      }
    };
  }, [clearHideTimer]);

  useEffect(() => {
    if (!isElectron || !window.api?.onFileOpened) return;

    const unsubscribe = window.api.onFileOpened((data) => {
      if (data && data.fileHash) {
        navigateToReader(navigate, {
          fileHash: data.fileHash,
          fileBuffer: data.fileBuffer,
          fileName: data.title,
          filePath: data.filePath,
          fileType: data.fileType,
          source: "local",
        });
      }
    });

    return unsubscribe;
  }, [isElectron, navigate]);

  const handleAutoHideToggle = (enabled: boolean) => {
    setAutoHideEnabled(enabled);
    setPanelsVisible(true);
  };

  const handleAutoHideOverlayToggle = (enabled: boolean) => {
    setAutoHideOverlay(enabled);
  };

  const openSettings = (
    tab?: SettingsTabId,
    friendId: string | null = null,
  ) => {
    setSettingsInitialTab(tab);
    setSettingsFriendId(friendId);
    setSettingsOpen(true);
  };

  useEffect(() => {
    const handleOpenSettings = (event: Event) => {
      const detail = (
        event as CustomEvent<{ tab?: SettingsTabId; friendId?: string }>
      ).detail;
      openSettings(detail?.tab, detail?.friendId || null);
    };

    window.addEventListener("lyceum:open-settings", handleOpenSettings);
    return () =>
      window.removeEventListener("lyceum:open-settings", handleOpenSettings);
  }, []);

  useEffect(() => {
    const handleOpenConversion = () => {
      setConversionOpen(true);
    };

    window.addEventListener("lyceum:open-conversion", handleOpenConversion);
    return () =>
      window.removeEventListener(
        "lyceum:open-conversion",
        handleOpenConversion,
      );
  }, []);

  useEffect(() => {
    if (location.pathname === "/conversion") {
      setConversionOpen(true);
      navigate("/library", { replace: true });
    }
  }, [location.pathname, navigate]);

  const handleOpenConverted = useCallback(
    async (item: ConversionQueueItem) => {
      if (!item.outputHash || !item.outputPath) return;
      const launch = await resolveLibraryBook({ filePath: item.outputPath, fileHash: item.outputHash });
      if (!launch) return;
      setConversionOpen(false);
      navigateToReader(navigate, launch);
    },
    [navigate],
  );

  const handleSidebarSignOut = async () => {
    await authSignOut();
    setSignOutConfirmationOpen(false);
    setSettingsOpen(false);
    navigate("/signin", { replace: true });
  };

  useEffect(() => {
    if (!showAppNavigation || !settings.hotkeysEnabled) return;

    const enabledRoutes = getEnabledNavigationRoutes(settings);
    const bindings = settings.hotkeysCustomized
      ? settings.hotkeyBindings
      : getDefaultHotkeyBindings(settings);

    const activateRoute = (routeId: NavigationRouteId) => {
      const route = enabledRoutes.find((candidate) => candidate.id === routeId);
      if (!route) return;
      if (route.id === "conversion") {
        setConversionOpen(true);
      } else if (route.path) {
        navigate(route.path);
      }
    };

    const openBoundRoute = (key: string): boolean => {
      const binding = Object.entries(bindings).find(([, bound]) => bound === key);
      if (!binding) return false;
      activateRoute(binding[0] as NavigationRouteId);
      return true;
    };

    const handleHotkey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      // Ctrl/Cmd+number works everywhere, even while typing.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        if (openBoundRoute(event.key)) event.preventDefault();
        return;
      }
      const isEditable = target?.closest(
        "input, textarea, select, [contenteditable='true']",
      );
      if (isEditable || event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === "Escape") {
        if (settingsOpen || conversionOpen || signOutConfirmationOpen) return;
        event.preventDefault();
        showPanels();
        const current =
          enabledRoutes.find((route) => route.path === location.pathname) ||
          enabledRoutes[0];
        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(`[data-sidebar-route="${current.id}"]`)
            ?.focus();
        });
        return;
      }

      const focusedRoute = target?.closest<HTMLElement>("[data-sidebar-route]");
      if (
        focusedRoute &&
        (event.key === "ArrowUp" || event.key === "ArrowDown")
      ) {
        event.preventDefault();
        const currentId = focusedRoute.dataset
          .sidebarRoute as NavigationRouteId;
        const currentIndex = enabledRoutes.findIndex(
          (route) => route.id === currentId,
        );
        const direction = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          (currentIndex + direction + enabledRoutes.length) %
          enabledRoutes.length;
        const nextRoute = enabledRoutes[nextIndex];
        activateRoute(nextRoute.id);
        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(
              `[data-sidebar-route="${nextRoute.id}"]`,
            )
            ?.focus();
        });
        return;
      }

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };

    window.addEventListener("keydown", handleHotkey);
    // In the reader the main process takes the key first, so it also works
    // while a PDF or a web page has the focus.
    const unsubscribe = window.api?.onReadingShortcut?.((data) => {
      if (!data.alt && !data.shift) openBoundRoute(data.key);
    });
    return () => {
      window.removeEventListener("keydown", handleHotkey);
      unsubscribe?.();
    };
  }, [
    conversionOpen,
    location.pathname,
    navigate,
    settings,
    settingsOpen,
    showAppNavigation,
    showPanels,
    signOutConfirmationOpen,
  ]);

  return (
    <div
      className="lyceum-app relative h-screen w-screen overflow-hidden bg-surface-muted"
      style={{ padding: immersive ? 0 : APP_FRAME_SIZE }}
    >
      {settings.autoHideEnabled && isElectron && !panelsVisible && !immersive && !readerOwnsTopEdge && (
        <div
          data-testid="auto-hide-top-hitbox"
          className="absolute left-0 right-0 top-0 z-[100]"
          style={{ height: AUTO_HIDE_TRIGGER_SIZE }}
          onMouseEnter={showPanelsAfterEdgeIntent}
          onMouseLeave={cancelEdgeIntent}
        />
      )}
      {settings.autoHideEnabled && isElectron && !panelsVisible && !immersive && (
        <div
          data-testid="auto-hide-left-hitbox"
          className="absolute bottom-0 left-0 top-0 z-[100]"
          style={{ width: AUTO_HIDE_TRIGGER_SIZE }}
          onMouseEnter={showPanelsAfterEdgeIntent}
          onMouseLeave={cancelEdgeIntent}
        />
      )}
      <div className="relative flex h-full w-full flex-col overflow-hidden rounded bg-background text-foreground">
        <AppToaster />
        {isElectron && <ZoomIndicator />}
        {isElectron && !immersive && (
          <TitleBar
            collapsed={sidebarCollapsed}
            isLoggedIn={isLoggedIn}
            onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
            autoHideEnabled={settings.autoHideEnabled}
            autoHideOverlay={settings.autoHideOverlay}
            withReader={barOverReader}
            onAutoHideToggle={handleAutoHideToggle}
            onAutoHideOverlayToggle={handleAutoHideOverlayToggle}
            panelsVisible={panelsVisible}
            onShowPanels={showPanels}
            onHidePanels={() => hidePanels()}
          />
        )}
        <ConversionQueueProvider>
          <div className="relative flex flex-1 overflow-hidden">
            {/* {showAppNavigation && ( */}
              {!immersive && <Sidebar
                collapsed={sidebarCollapsed}
                autoHideEnabled={settings.autoHideEnabled}
                autoHideOverlay={settings.autoHideOverlay}
                panelsVisible={panelsVisible}
                onShowPanels={showPanels}
                onHidePanels={() => hidePanels()}
                settingsOpen={settingsOpen}
                conversionOpen={conversionOpen}
                onOpenSettings={() => openSettings()}
                onOpenConversion={() => setConversionOpen(true)}
                onSignOut={() => setSignOutConfirmationOpen(true)}
                isLoggedIn={isLoggedIn !== false}
                friendRequestCount={pendingFriendRequestCount}
              />}
            {/* )} */}
            <main
              className="flex-1 overflow-y-auto"
              onMouseEnter={() => settings.autoHideEnabled && hidePanels(250)}
            >
              <ErrorBoundary variant="page" resetKey={location.pathname}>
                <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute
                        isLoggedIn={isLoggedIn}
                        startWithoutAccount="/library"
                        children={<Dashboard />}
                      />
                    }
                  />

                  {/* The register screen now lives on the dashboard; keep old links and restored tabs working. */}
                  <Route path="/add_reading" element={<Navigate to="/" replace />} />

                  <Route
                    path="/reading"
                    // element={
                    //   <ProtectedRoute
                    //     isLoggedIn={isLoggedIn}
                    //     children={<ReadingPage />}
                    //   />
                    // }
                  element={<ReadingPage />}
                  />

                  <Route
                    path="/library"
                    // element={
                    //   <ProtectedRoute
                    //     isLoggedIn={isLoggedIn}
                    //     children={<Library />}
                    //   />
                    // }
                    element={<Library />}
                  />


                  <Route
                    path="/conversion"
                    // element={
                    //   <ProtectedRoute
                    //     isLoggedIn={isLoggedIn}
                    //     children={<Dashboard />}
                    //   />
                    // }
                    element={<Dashboard />}
                  />

                  <Route path="/notes" element={settings.betaFeatures.notesWall ? <NotesWallPage /> : <NotesPage />} />

                  <Route
                    path="/pdf-builder"
                    element={
                      settings.betaFeatures.pdfBuilder
                        ? <PdfBuilderPage />
                        : <Navigate to="/" replace />
                    }
                  />


                  <Route path="/signin" element={<SignIn />} />
                  <Route path="/signup" element={<SignUp />} />
                  <Route
                    path="/forgot-password"
                    element={<ForgotPasswordPage />}
                  />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />
                </Routes>
                </Suspense>
              </ErrorBoundary>
            </main>
            {/* {showAppNavigation && ( */}
              {/* <> */}
                {/* Mounted on first open, then kept for their close animation. */}
                {conversionMounted && (
                  <Suspense fallback={null}>
                    <ConversionDialog
                      isOpen={conversionOpen}
                      onClose={() => setConversionOpen(false)}
                      onOpenConverted={handleOpenConverted}
                    />
                  </Suspense>
                )}
                <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
                {settingsMounted && (
                  <Suspense fallback={null}>
                    <SettingsDialog
                      isOpen={settingsOpen}
                      onClose={() => setSettingsOpen(false)}
                      initialTab={settingsInitialTab}
                      initialFriendId={settingsFriendId}
                    />
                  </Suspense>
                )}
                <WhatsNewDialog />
                <CommandPalette
                  onOpenSettings={(tab) => openSettings(tab)}
                  onOpenConversion={() => setConversionOpen(true)}
                />
                <ConfirmDialog
                  isOpen={signOutConfirmationOpen}
                  title={t("settings:account.signOutConfirmTitle")}
                  message={t("settings:account.signOutConfirmMessage")}
                  confirmLabel={t("settings:account.signOutConfirmLabel")}
                  onConfirm={() => void handleSidebarSignOut()}
                  onCancel={() => setSignOutConfirmationOpen(false)}
                  isDanger
                />
              {/* </> */}
            {/* )} */}
          </div>
        </ConversionQueueProvider>
      </div>
    </div>
  );
}

function App() {
  const location = useLocation();
  // Also while no reader is on screen: the file of any book may change.
  useEffect(() => window.api?.onBookFileReplaced?.(({ from, to, marksLayer }) => moveBookStorage(from, to, marksLayer)), []);
  // Detached reading windows render only the reader, not the app shell.
  if (location.pathname === "/reader-window") {
    return (
      <AuthProvider>
        <AppToaster />
        <Suspense fallback={<RouteFallback />}>
          <ReaderWindowPage />
        </Suspense>
      </AuthProvider>
    );
  }
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
