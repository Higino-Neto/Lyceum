import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import useReadingSession from "./hooks/useReadingSession";
import { useReaderFocusMode } from "./hooks/useReaderFocusMode";
import { useReaderShortcuts } from "./hooks/useReaderShortcuts";
import { usePaneFocusTracking } from "./hooks/usePaneFocusTracking";
import ReadingSessionCompletedModal from "./components/ReadingSessionCompletedModal";
import type { PdfRenderer } from "./components/pdf-reader/pdfRenderer";
import { TabProvider, useTabContext } from "../../contexts/TabContext";
import TabStrip, { TabDragPreview } from "./components/browser/TabStrip";
import BrowserToolbar from "./components/browser/BrowserToolbar";
import { navigateLiveHistory } from "./components/browser/live/liveSupport";
import ReaderStage from "./components/browser/ReaderStage";
import type { OmniboxHandle } from "./components/browser/Omnibox";
import type { PaneSession } from "./components/browser/ReaderPane";
import { resolveDropTarget, type DropTarget, type Point } from "../../features/reader-tabs/model/dropZones";
import { bookLocation, NOTES_LOCATION, webLocation } from "../../features/reader-tabs/model/locations";
import { OPEN_WEB_TAB_EVENT, type OpenWebTabDetail } from "../../features/reader-tabs/web/openInApp";
import type { FileType } from "../../types/DocumentTab";
import { springFast } from "../../utils/motionPresets";
import { useNotebookControls } from "../../features/notes/useNotebookControls";
import { setReaderChromeOverlay, setReaderChromePeek, useAppBarOverlay } from "../../features/reader-tabs/readerChrome";
import { releaseLaunchBuffer, withLaunchBuffer } from "../../features/reader-tabs/readerLaunch";
import { useTranslation } from "react-i18next";

export interface ReadingLaunchState {
  fileBuffer?: ArrayBuffer;
  fileHash?: string;
  fileName?: string;
  filePath?: string;
  fileType?: FileType;
  pdfRenderer?: PdfRenderer;
  source?: "library" | "local";
  libraryDocumentId?: string;
  navigationId?: string;
  /** Open the Caderno beside the book (e.g. "notes" in the library). */
  openNotebook?: boolean;
  /** Open a web page instead of a book (e.g. a note taken on an article). */
  webUrl?: string;
}

const processedNavigationIds = new Set<string>();

/** How long restored tabs wait for a book handed over by the OS. */
const LAUNCH_WAIT_MS = 8000;

function inferFileType(fileName?: string, fileType?: FileType): FileType {
  if (fileType) {
    return fileType;
  }

  const extension = fileName?.toLowerCase().split(".").pop();
  if (extension === "lyceum") return "lyceum";
  return extension === "epub" ? "epub" : "pdf";
}

interface ReadingWorkspaceProps {
  incomingTab?: ReadingLaunchState | null;
  onIncomingTabConsumed?: () => void;
  onEmptyTabs?: () => void;
  /** Shown as a ✕ at the end of the tab strip when the workspace lives in a side panel. */
  onClosePanel?: () => void;
  enableShortcuts?: boolean;
  className?: string;
}

/**
 * The reading "browser": tab strip, toolbar with omnibox, and the reading
 * stage (single pane or split). Dragging a tab onto the stage splits or
 * focuses it; dragging it out of the window opens a reading window.
 */
export function ReadingWorkspace({
  incomingTab = null,
  onIncomingTabConsumed,
  onEmptyTabs,
  onClosePanel,
  enableShortcuts = true,
  className = "",
}: ReadingWorkspaceProps) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const {
    scope,
    tabs,
    activeTab,
    activeTabId,
    visibleTabIds,
    openLocation,
    openNewTab,
    openReadableFile,
    removeTab,
    setActiveTab,
    reorderTabs,
    dropTab,
    detachTab,
    goBack,
    goForward,
    toggleSplit,
    getTabById,
  } = useTabContext();
  const session = useReadingSession();
  const [totalBookPages, setTotalBookPages] = useState(0);
  const canFocus = scope !== "preview";
  const canDetach = scope !== "preview" && Boolean(window.api?.openInNewWindow);
  const { focusMode, autoHide, fullscreen, peek, reveal, toggleAutoHide, toggleFocusMode, exitFocusMode } = useReaderFocusMode(canFocus);
  const omniboxRef = useRef<OmniboxHandle | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hadTabsRef = useRef(false);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragOriginRef = useRef<Point | null>(null);
  const dropTargetRef = useRef<DropTarget | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // "Open in Google Translate" and similar links from popovers open as a tab here.
  useEffect(() => {
    if (scope === "preview") return;
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenWebTabDetail>).detail;
      if (!detail?.url) return;
      event.preventDefault();
      openLocation(webLocation(detail.url, detail.title), { disposition: "new" });
    };
    window.addEventListener(OPEN_WEB_TAB_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_WEB_TAB_EVENT, onOpen);
  }, [openLocation, scope]);

  useEffect(() => {
    setTotalBookPages(0);
  }, [activeTab?.fileHash]);

  const handleOpenFile = useCallback(async () => {
    const result = await openReadableFile();
    if (!result) {
      return;
    }
    const current = getTabById(activeTabId ?? "");
    const reuseBlankTab = current?.kind === "newtab" && current.back.length === 0;
    openLocation(
      bookLocation(result.fileHash, result.fileName, result.fileType, { source: "local", filePath: result.filePath }),
      { disposition: reuseBlankTab ? "current" : "new", buffer: result.buffer },
    );
  }, [activeTabId, getTabById, openLocation, openReadableFile]);

  // Opening a book from elsewhere in the app (library, dashboard, OS).
  useEffect(() => {
    if (!incomingTab?.fileHash) {
      return;
    }

    if (incomingTab.navigationId && processedNavigationIds.has(incomingTab.navigationId)) {
      onIncomingTabConsumed?.();
      return;
    }

    if (incomingTab.navigationId) {
      processedNavigationIds.add(incomingTab.navigationId);
    }

    const current = getTabById(activeTabId ?? "");
    const reuseBlankTab = current?.kind === "newtab" && current.back.length === 0;
    const openedId = incomingTab.webUrl ? openLocation(
      webLocation(incomingTab.webUrl, incomingTab.fileName),
      { disposition: reuseBlankTab ? "current" : "new" },
    ) : openLocation(
      bookLocation(
        incomingTab.fileHash,
        incomingTab.fileName || t("reading:unnamedBook"),
        inferFileType(incomingTab.fileName, incomingTab.fileType),
        {
          filePath: incomingTab.filePath,
          source: incomingTab.source || "local",
          libraryDocumentId: incomingTab.libraryDocumentId,
          pdfRenderer: incomingTab.pdfRenderer,
        },
      ),
      { disposition: reuseBlankTab ? "current" : "new", buffer: incomingTab.fileBuffer },
    );
    if (incomingTab.openNotebook && openedId && scope !== "preview") {
      openLocation(NOTES_LOCATION, { disposition: "split", tabId: openedId });
    }
    onIncomingTabConsumed?.();
    // Only react to a new launch request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingTab]);

  // Like a browser window: the main workspace always keeps a tab (a new tab
  // page when everything is closed); other scopes report that they emptied.
  useEffect(() => {
    if (tabs.length > 0) {
      hadTabsRef.current = true;
      return;
    }
    if (incomingTab?.fileHash) return;
    if (hadTabsRef.current && scope !== "main") {
      onEmptyTabs?.();
    } else if (scope !== "preview") {
      openNewTab();
    }
  }, [incomingTab?.fileHash, onEmptyTabs, openNewTab, scope, tabs.length]);

  usePaneFocusTracking(visibleTabIds.length === 2, activeTabId, setActiveTab);
  const { toggleNotebook } = useNotebookControls();

  const focusOmnibox = useCallback(() => {
    if (focusMode) reveal();
    window.requestAnimationFrame(() => omniboxRef.current?.focus());
  }, [focusMode, reveal]);

  useReaderShortcuts(enableShortcuts, {
    closeTab: () => activeTabId && removeTab(activeTabId),
    newTab: () => openNewTab(),
    openFile: () => void handleOpenFile(),
    focusOmnibox,
    toggleSplit,
    cycleTab: (offset) => {
      if (tabs.length === 0) return;
      const index = Math.max(tabs.findIndex((tab) => tab.id === activeTabId), 0);
      setActiveTab(tabs[(index + offset + tabs.length) % tabs.length].id);
    },
    activateTabNumber: (key) => {
      const target = key === "9" ? tabs[tabs.length - 1] : tabs[Number.parseInt(key, 10) - 1];
      if (target) setActiveTab(target.id);
    },
    back: () => activeTabId && !navigateLiveHistory(activeTabId, "back") && goBack(activeTabId),
    forward: () => activeTabId && !navigateLiveHistory(activeTabId, "forward") && goForward(activeTabId),
    toggleFocus: toggleFocusMode,
    toggleNotebook: () => {
      if (scope !== "preview") toggleNotebook();
    },
    escape: () => {
      if (!fullscreen) return false;
      exitFocusMode();
      return true;
    },
  });

  const paneSession = useMemo<PaneSession>(() => ({
    hasSessionStarted: session.sessionStart,
    hasSessionFinished: session.sessionFinish,
    onReadingInfo: session.handleReadingInfo,
    onTotalBookPages: setTotalBookPages,
  }), [session.handleReadingInfo, session.sessionFinish, session.sessionStart]);

  const pointerFrom = (event: DragMoveEvent | DragEndEvent): Point | null => {
    const origin = dragOriginRef.current;
    return origin ? { x: origin.x + event.delta.x, y: origin.y + event.delta.y } : null;
  };

  const updateDropTarget = (pointer: Point | null) => {
    const box = (element: HTMLElement | null) => element?.getBoundingClientRect() ?? null;
    const next = pointer
      ? resolveDropTarget(pointer, { strip: box(stripRef.current), stage: box(stageRef.current), viewport: { width: window.innerWidth, height: window.innerHeight } })
      : null;
    dropTargetRef.current = next;
    setDropTarget((current) => (current === next ? current : next));
  };

  const handleDragStart = (event: DragStartEvent) => {
    const activator = event.activatorEvent as PointerEvent | MouseEvent | null;
    dragOriginRef.current = activator && "clientX" in activator ? { x: activator.clientX, y: activator.clientY } : null;
    setDraggingId(String(event.active.id));
    dropTargetRef.current = "strip";
    setDropTarget("strip");
  };

  const resetDrag = () => {
    setDraggingId(null);
    setDropTarget(null);
    dropTargetRef.current = null;
    dragOriginRef.current = null;
  };

  const handleDragEnd = (event: DragEndEvent) => {
    updateDropTarget(pointerFrom(event));
    const target = dropTargetRef.current;
    const tabId = String(event.active.id);
    resetDrag();
    if (target === "strip") {
      const overId = event.over?.id ? String(event.over.id) : null;
      if (overId && overId !== tabId) reorderTabs(tabId, overId);
    } else if (target === "left" || target === "right" || target === "center") {
      dropTab(tabId, target);
    } else if (target === "outside" && canDetach && getTabById(tabId)?.kind === "book") {
      void detachTab(tabId);
    }
  };

  const draggedTab = draggingId ? tabs.find((tab) => tab.id === draggingId) ?? null : null;
  const chromeVisible = !focusMode || peek;
  // Over the pages it would also cover the bar of the reader, which moves down.
  const chromeRef = useRef<HTMLElement | null>(null);
  const appBar = useAppBarOverlay();
  useLayoutEffect(() => {
    setReaderChromeOverlay(focusMode && peek ? (chromeRef.current?.offsetHeight ?? 0) + appBar : 0);
    return () => setReaderChromeOverlay(0);
  }, [appBar, focusMode, peek]);
  // The app's own bar, hidden too, comes and goes with these.
  useLayoutEffect(() => {
    setReaderChromePeek(focusMode && peek);
    return () => setReaderChromePeek(false);
  }, [focusMode, peek]);

  return (
    <>
      {session.showModal && (
        <ReadingSessionCompletedModal
          session={session.session}
          totalBookPages={totalBookPages}
          onReset={session.handleReset}
          onClose={() => session.setShowModal(false)}
          onSubmit={session.handleSubmit}
        />
      )}

      <div
        data-reader-workspace
        data-tab-dragging={draggingId ? "true" : undefined}
        className={["relative flex h-full flex-col overflow-hidden bg-background", className].filter(Boolean).join(" ")}
      >
        <DndContext
          sensors={sensors}
          // Only sort the strip while the pointer is over it; elsewhere the
          // drop zones decide, and tabs must not shuffle under the drag.
          collisionDetection={(args) => (dropTargetRef.current === "strip" ? closestCenter(args) : [])}
          onDragStart={handleDragStart}
          onDragMove={(event) => updateDropTarget(pointerFrom(event))}
          onDragEnd={handleDragEnd}
          onDragCancel={resetDrag}
        >
          <AnimatePresence initial={false}>
            {chromeVisible && (
              <motion.header
                key="reader-chrome"
                ref={chromeRef}
                data-reader-chrome
                className={focusMode ? "absolute inset-x-0 top-0 z-50 bg-background" : "relative flex-shrink-0"}
                style={focusMode ? { top: appBar } : undefined}
                initial={focusMode && !reduceMotion ? { y: -96, opacity: 0 } : false}
                animate={{ y: 0, opacity: 1 }}
                exit={focusMode && !reduceMotion ? { y: -96, opacity: 0 } : { opacity: 1 }}
                transition={reduceMotion ? { duration: 0 } : springFast}
              >
                <TabStrip ref={stripRef} canDetach={canDetach} onClosePanel={onClosePanel} />
                <BrowserToolbar
                  ref={omniboxRef}
                  autoHide={autoHide}
                  fullscreen={fullscreen}
                  canFocus={canFocus}
                  onToggleAutoHide={toggleAutoHide}
                  onToggleFullscreen={toggleFocusMode}
                  onOpenFile={() => void handleOpenFile()}
                  webTab={activeTab?.kind === "web" && activeTab.url ? activeTab : null}
                />
                <div className="h-px bg-border" />
              </motion.header>
            )}
          </AnimatePresence>

          {tabs.length > 0 ? (
            <ReaderStage
              ref={stageRef}
              chromeless={fullscreen}
              session={paneSession}
              dropTarget={dropTarget}
              isDragging={Boolean(draggingId)}
              onOpenFile={() => void handleOpenFile()}
            />
          ) : (
            <div className="flex-1 bg-surface" />
          )}

          <DragOverlay dropAnimation={null}>
            {draggedTab ? <TabDragPreview tab={draggedTab} /> : null}
          </DragOverlay>
        </DndContext>

        {focusMode && !peek && (
          // Hot strip: reveals the hidden chrome even over live pages and the PDF frame.
          <div aria-hidden className="absolute inset-x-0 top-0 z-[45] h-1.5" onPointerEnter={reveal} />
        )}
        {fullscreen && !peek && (
          <motion.p
            className="pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded-sm bg-surface-muted px-3 py-1 text-xs text-foreground-muted"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 1, 0] }}
            transition={{ duration: reduceMotion ? 0 : 2.4, times: [0, 0.1, 0.8, 1] }}
          >
            {t("tabs:focus.hint")}
          </motion.p>
        )}
      </div>
    </>
  );
}

export default function ReadingPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const rawRouteState = (location.state as ReadingLaunchState | null) ?? null;
  const routeState = useMemo(() => withLaunchBuffer(rawRouteState), [rawRouteState]);

  const handleRouteStateConsumed = useCallback(() => {
    releaseLaunchBuffer(rawRouteState?.navigationId);
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: null,
    });
  }, [location.pathname, location.search, navigate, rawRouteState?.navigationId]);

  // Opened by the OS with a book (`#/reading?launch=1`): the book arrives
  // over IPC a moment later, so restored tabs wait for it instead of loading.
  const [awaitingLaunch, setAwaitingLaunch] = useState(
    () => new URLSearchParams(location.search).get("launch") === "1" && !rawRouteState,
  );
  useEffect(() => {
    if (!awaitingLaunch) return;
    if (rawRouteState) {
      setAwaitingLaunch(false);
      return;
    }
    const timer = window.setTimeout(() => setAwaitingLaunch(false), LAUNCH_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [awaitingLaunch, rawRouteState]);

  return (
    <TabProvider scope="main" hydrationPaused={awaitingLaunch}>
      <ReadingWorkspace
        incomingTab={routeState}
        onIncomingTabConsumed={handleRouteStateConsumed}
      />
    </TabProvider>
  );
}
