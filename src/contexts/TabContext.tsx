import { loadNotebookShare } from "../features/notes/notebookSize";
import { isEconomyMode } from "../lib/performanceProfile";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  DocumentTab,
  FileType,
  PdfRenderer,
  SplitPair,
  TabLocation,
} from "../types/DocumentTab";
import { useTranslation } from "../i18n";
import {
  activateTab,
  closeOtherTabs as closeOtherTabsInState,
  closeTab,
  createSplit,
  createTab,
  dropTabOnZone,
  EMPTY_TABS_STATE,
  evictBuffers,
  findSplit,
  findTabByLocation,
  followWebNavigation as followWebNavigationInState,
  getVisibleTabIds,
  goBack as goBackInState,
  goForward as goForwardInState,
  insertTab,
  navigateTab as navigateTabInState,
  reorderTabs as reorderTabsInState,
  replaceBookFile,
  replaceTab,
  setSplitRatio as setSplitRatioInState,
  swapSplitSides,
  unsplitTab as unsplitTabInState,
  type DropZone,
  type SplitSide,
  type TabsState,
} from "../features/reader-tabs/model/tabsModel";
import { moveBookStorage } from "../features/reader-tabs/bookIdentity";
import { loadTabsFromStorage, saveTabsToStorage } from "../features/reader-tabs/model/tabsStorage";
import { bookLocation, NEW_TAB_LOCATION, type BookLocationOptions } from "../features/reader-tabs/model/locations";

// Keep at most this many decoded book buffers alive in React state at once.
// Visible tabs (both panes of a split) are always kept; the remaining slots
// cover the most recently used tabs so switching between a few books stays
// instant while memory stays bounded regardless of how many tabs are open.
// Book bytes stay on a tab only while it is on screen (two panes in a split,
// plus the last tab in single view for quick back-and-forth). Tabs you leave
// reload when focused again, usually straight from bookBufferCache.
const MAX_STATE_BUFFERS = 2;
// Module-level cache of decoded buffers keyed by file hash. Unlike React state
// this survives tab switches, so re-activating a book reuses its bytes instead
// of re-reading the file from disk and re-cloning it over IPC.
const MAX_CACHED_BUFFERS = 6;
const MAX_CACHED_BUFFER_BYTES = 128 * 1024 * 1024;
/** Economy mode keeps far fewer book bytes around (EPUBs stream anyway). */
const ECONOMY_CACHED_BUFFERS = 2;
const ECONOMY_CACHED_BUFFER_BYTES = 32 * 1024 * 1024;

/** Formats that need a copy made first take a while; past this something is stuck. */
const OPEN_LIMIT_MS = 3 * 60_000;

/** A file that never answers (a disk that went away) ends as an error, not as a wait. */
function withinTime<T>(work: Promise<T>, limit: number, message: () => string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message())), limit);
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

class BookBufferCache {
  private entries = new Map<string, ArrayBuffer>();
  private totalBytes = 0;

  constructor(private readonly capacity: number, private readonly maxBytes: number) {}

  get(fileHash: string): ArrayBuffer | undefined {
    const buffer = this.entries.get(fileHash);
    if (buffer === undefined) {
      return undefined;
    }

    this.entries.delete(fileHash);
    this.entries.set(fileHash, buffer);
    return buffer;
  }

  set(fileHash: string, buffer: ArrayBuffer): void {
    const previous = this.entries.get(fileHash);
    if (previous) this.totalBytes -= previous.byteLength;
    this.entries.delete(fileHash);
    if (buffer.byteLength > this.maxBytes) return;

    this.entries.set(fileHash, buffer);
    this.totalBytes += buffer.byteLength;

    const economy = isEconomyMode();
    const capacity = economy ? Math.min(this.capacity, ECONOMY_CACHED_BUFFERS) : this.capacity;
    const maxBytes = economy ? Math.min(this.maxBytes, ECONOMY_CACHED_BUFFER_BYTES) : this.maxBytes;
    while (this.entries.size > capacity || this.totalBytes > maxBytes) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) {
        break;
      }
      this.totalBytes -= this.entries.get(oldest)?.byteLength ?? 0;
      this.entries.delete(oldest);
    }
  }
}

const bookBufferCache = new BookBufferCache(MAX_CACHED_BUFFERS, MAX_CACHED_BUFFER_BYTES);

/** main: the persisted /reading workspace; detached: a reading window; preview: library side pane. */
export type TabScope = "main" | "detached" | "preview";

/** Where to open a location: in the given/active tab, a new tab, or a split next to the active tab. */
export type OpenDisposition = "current" | "new" | "split";

interface OpenFileResult {
  fileHash: string;
  fileName: string;
  fileType: FileType;
  filePath?: string;
  buffer?: ArrayBuffer;
}

export interface InitialTabData {
  fileHash: string;
  fileName: string;
  fileType: FileType;
  filePath?: string;
  libraryDocumentId?: string;
  pdfRenderer?: PdfRenderer;
  source?: "library" | "local";
}

export interface BookTabOptions extends BookLocationOptions {
  buffer?: ArrayBuffer;
}

/** The Caderno opens narrower than a second book. */
const splitRatioFor = (location: TabLocation) => (location.kind === "notes" ? 1 - loadNotebookShare() : 0.5);

interface TabContextValue {
  scope: TabScope;
  tabs: DocumentTab[];
  activeTabId: string | null;
  activeTab: DocumentTab | null;
  splits: SplitPair[];
  /** Tabs on screen, left to right (two when the active tab is in a split). */
  visibleTabIds: string[];
  activeSplit: SplitPair | null;
  /** Opens (or switches to) a book in a new tab. */
  addTab: (fileHash: string, fileName: string, fileType: FileType, options?: BookTabOptions) => string;
  /** Opens any location following browser rules; returns the tab id that shows it. */
  openLocation: (
    location: TabLocation,
    options?: { disposition?: OpenDisposition; tabId?: string; buffer?: ArrayBuffer; replace?: boolean },
  ) => string | null;
  openNewTab: (options?: { split?: boolean }) => string;
  removeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  reorderTabs: (activeId: string, overId: string) => void;
  goBack: (tabId: string) => void;
  goForward: (tabId: string) => void;
  dropTab: (tabId: string, zone: DropZone) => void;
  splitTab: (tabId: string, side?: SplitSide) => void;
  unsplitTab: (tabId: string) => void;
  toggleSplit: () => void;
  setSplitRatio: (tabId: string, ratio: number) => void;
  /** Swaps the left and right tabs of the split `tabId` is in. */
  swapSplit: (tabId: string) => void;
  detachTab: (tabId: string) => Promise<void>;
  updateTabBuffer: (tabId: string, buffer: ArrayBuffer) => void;
  /** Renames a tab (e.g. once a web page title is known). */
  updateTabTitle: (tabId: string, fileName: string) => void;
  /** New name or path of a book, in every tab that shows it. */
  updateBookFile: (fileHash: string, change: { fileName?: string; filePath?: string }) => void;
  /** A live web page navigated by itself: show its new URL/title without a tab-history entry. */
  followWebNavigation: (tabId: string, url: string, title?: string) => void;
  getTabById: (tabId: string) => DocumentTab | undefined;
  openPdfFile: () => Promise<OpenFileResult | undefined>;
  openEpubFile: () => Promise<OpenFileResult | undefined>;
  openReadableFile: () => Promise<OpenFileResult | undefined>;
}

interface TabProviderProps {
  children: React.ReactNode;
  scope?: TabScope;
  initialTab?: InitialTabData | null;
  /**
   * Hold off reopening restored tabs (e.g. while a book handed over by the
   * OS is on its way, so the old active tab does not load for nothing).
   */
  hydrationPaused?: boolean;
}

const TabContext = createContext<TabContextValue | null>(null);

export function useTabContext() {
  const context = useContext(TabContext);
  if (!context) {
    throw new Error("useTabContext must be used within TabProvider");
  }
  return context;
}

function inferTabFileType(
  filePath?: string,
  fileName?: string,
  fallback: FileType = "pdf"
): FileType {
  const value = (filePath || fileName || "").toLowerCase();
  if (value.endsWith(".epub")) {
    return "epub";
  }

  if (value.endsWith(".pdf")) {
    return "pdf";
  }

  return fallback;
}

function createInitialState(scope: TabScope, initialTab?: InitialTabData | null): TabsState {
  if (scope === "main") {
    return loadTabsFromStorage();
  }

  if (!initialTab) {
    return EMPTY_TABS_STATE;
  }

  const tab = createTab(bookLocation(initialTab.fileHash, initialTab.fileName, initialTab.fileType, initialTab), {
    restored: true,
  });
  return insertTab(EMPTY_TABS_STATE, tab);
}

export function TabProvider({
  children,
  scope = "main",
  initialTab = null,
  hydrationPaused = false,
}: TabProviderProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<TabsState>(() => createInitialState(scope, initialTab));
  const stateRef = useRef(state);
  /** Book each tab is opening: one that moved to another book opens that one too. */
  const pendingLoadsRef = useRef<Map<string, string>>(new Map());

  // Every transition goes through here so the ref is current synchronously
  // (callers may chain several actions in one event handler) and buffers of
  // tabs that left the screen are released.
  const commit = useCallback((transition: (current: TabsState) => TabsState) => {
    const next = evictBuffers(transition(stateRef.current), MAX_STATE_BUFFERS);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
  }, []);

  useEffect(() => window.api?.onBookFileReplaced?.(({ from, to, marksLayer }) => {
    moveBookStorage(from, to, marksLayer);
    commit((current) => replaceBookFile(current, from, to));
  }), [commit]);

  useEffect(() => {
    if (scope === "main") {
      saveTabsToStorage(state);
    }
  }, [scope, state]);

  useEffect(() => {
    return () => {
      if (scope === "main") {
        saveTabsToStorage(stateRef.current);
      }
    };
  }, [scope]);

  const { tabs, activeTabId, splits } = state;

  const activeTab = useMemo(() => {
    return tabs.find((tab) => tab.id === activeTabId) ?? null;
  }, [activeTabId, tabs]);

  const visibleTabIds = useMemo(() => getVisibleTabIds(state), [state]);
  const shownBooks = useMemo(
    () => tabs.flatMap((tab) => (visibleTabIds.includes(tab.id) && tab.fileHash ? [tab.fileHash] : [])).join("|"),
    [tabs, visibleTabIds],
  );
  useEffect(() => {
    window.api?.setOpenBooks?.(scope, shownBooks ? shownBooks.split("|") : []);
    return () => window.api?.setOpenBooks?.(scope, []);
  }, [scope, shownBooks]);
  const activeSplit = useMemo(() => findSplit(splits, activeTabId) ?? null, [activeTabId, splits]);

  const openPdfFile = useCallback(async () => {
    try {
      const document = await window.api.openPdf();
      if (!document) {
        return undefined;
      }

      return {
        fileHash: document.fileHash,
        fileName: document.title,
        fileType: "pdf" as const,
        filePath: document.filePath,
        buffer: document.fileBuffer,
      };
    } catch (error) {
      console.error("Error opening PDF:", error);
      return undefined;
    }
  }, []);

  const openEpubFile = useCallback(async () => {
    try {
      const document = await window.api.openEpub();
      if (!document) {
        return undefined;
      }

      return {
        fileHash: document.fileHash,
        fileName: document.title,
        fileType: "epub" as const,
        filePath: document.filePath,
        buffer: document.fileBuffer,
      };
    } catch (error) {
      console.error("Error opening EPUB:", error);
      return undefined;
    }
  }, []);

  const openReadableFile = useCallback(async () => {
    try {
      const document = await window.api.openReadableFile();
      if (!document) {
        return undefined;
      }

      const fileType: FileType = document.fileType === "epub" ? "epub" : "pdf";

      return {
        fileHash: document.fileHash,
        fileName: document.title,
        fileType,
        filePath: document.filePath,
        buffer: document.fileBuffer,
      };
    } catch (error) {
      console.error("Error opening readable file:", error);
      return undefined;
    }
  }, []);

  const openLocation = useCallback<TabContextValue["openLocation"]>((location, options = {}) => {
    const disposition = options.disposition ?? "new";
    if (options.buffer && location.kind === "book") {
      bookBufferCache.set(location.fileHash, options.buffer);
    }

    let resultId: string | null = null;
    commit((current) => {
      const existing = findTabByLocation(current, location);
      const sourceId = options.tabId ?? current.activeTabId;
      const source = current.tabs.find((tab) => tab.id === sourceId);

      // One tab per book or page: switch to it (refreshing what we learned),
      // and drop an empty new tab that was only used to search for it.
      if (existing) {
        resultId = existing.id;
        let next = replaceTab(current, existing.id, (tab) => ({
          ...tab,
          fileName: location.fileName || tab.fileName,
          filePath: location.filePath ?? tab.filePath,
          libraryDocumentId: location.libraryDocumentId ?? tab.libraryDocumentId,
          source: location.kind === "book" ? location.source : tab.source,
          buffer: options.buffer ?? tab.buffer,
          isLoading: options.buffer ? false : tab.isLoading,
          isResolved: options.buffer ? true : tab.isResolved,
          loadError: options.buffer ? undefined : tab.loadError,
        }));
        if (disposition === "split" && source && source.id !== existing.id) {
          next = createSplit(next, source.id, existing.id, "right", splitRatioFor(location));
        } else {
          next = activateTab(next, existing.id);
        }
        const sourceWasPlaceholder = source && source.id !== existing.id &&
          ((source.kind === "newtab" && source.back.length === 0) || options.replace);
        if (disposition === "current" && sourceWasPlaceholder) {
          next = closeTab(next, source!.id);
          next = activateTab(next, existing.id);
        }
        return next;
      }

      if (disposition === "current" && source) {
        resultId = source.id;
        return activateTab(navigateTabInState(current, source.id, location, options.buffer, { replace: options.replace }), source.id);
      }

      const tab = createTab(location, { buffer: options.buffer });
      resultId = tab.id;
      const inserted = insertTab(current, tab, { afterId: disposition === "split" ? sourceId : undefined });
      if (disposition === "split" && sourceId) {
        return createSplit(inserted, sourceId, tab.id, "right", splitRatioFor(location));
      }
      return inserted;
    });
    return resultId;
  }, [commit]);

  const addTab = useCallback<TabContextValue["addTab"]>((fileHash, fileName, fileType, options) => {
    return openLocation(bookLocation(fileHash, fileName, fileType, options), {
      disposition: "new",
      buffer: options?.buffer,
    }) ?? "";
  }, [openLocation]);

  const openNewTab = useCallback<TabContextValue["openNewTab"]>((options) => {
    const tab = createTab(NEW_TAB_LOCATION);
    commit((current) => {
      const sourceId = current.activeTabId;
      const inserted = insertTab(current, tab, { afterId: options?.split ? sourceId : undefined });
      return options?.split && sourceId ? createSplit(inserted, sourceId, tab.id, "right") : inserted;
    });
    return tab.id;
  }, [commit]);

  const removeTab = useCallback((tabId: string) => {
    pendingLoadsRef.current.delete(tabId);
    commit((current) => closeTab(current, tabId));
  }, [commit]);

  const closeOtherTabs = useCallback((tabId: string) => {
    commit((current) => closeOtherTabsInState(current, tabId));
  }, [commit]);

  const setActiveTab = useCallback((tabId: string) => {
    commit((current) => (current.activeTabId === tabId ? current : activateTab(current, tabId)));
  }, [commit]);

  const reorderTabs = useCallback((activeId: string, overId: string) => {
    commit((current) => reorderTabsInState(current, activeId, overId));
  }, [commit]);

  const goBack = useCallback((tabId: string) => {
    commit((current) => goBackInState(current, tabId));
  }, [commit]);

  const goForward = useCallback((tabId: string) => {
    commit((current) => goForwardInState(current, tabId));
  }, [commit]);

  const dropTab = useCallback((tabId: string, zone: DropZone) => {
    commit((current) => dropTabOnZone(current, tabId, zone));
  }, [commit]);

  const splitTab = useCallback((tabId: string, side: SplitSide = "right") => {
    commit((current) => dropTabOnZone(current, tabId, side));
  }, [commit]);

  const unsplitTab = useCallback((tabId: string) => {
    commit((current) => unsplitTabInState(current, tabId));
  }, [commit]);

  const toggleSplit = useCallback(() => {
    const current = stateRef.current;
    const active = current.activeTabId;
    if (!active) return;
    if (findSplit(current.splits, active)) {
      commit((state) => unsplitTabInState(state, active));
      return;
    }
    // Pair with the most recent other tab, or start a new tab to search in.
    if (current.tabs.length > 1) {
      commit((state) => {
        const partner = state.recent.find((id) => id !== active && state.tabs.some((tab) => tab.id === id))
          ?? state.tabs.find((tab) => tab.id !== active)!.id;
        return activateTab(createSplit(state, active, partner, "right"), active);
      });
      return;
    }
    openNewTab({ split: true });
  }, [commit, openNewTab]);

  const setSplitRatio = useCallback((tabId: string, ratio: number) => {
    commit((current) => setSplitRatioInState(current, tabId, ratio));
  }, [commit]);

  const swapSplit = useCallback((tabId: string) => {
    commit((current) => swapSplitSides(current, tabId));
  }, [commit]);

  const detachTab = useCallback(async (tabId: string) => {
    const tab = stateRef.current.tabs.find((candidate) => candidate.id === tabId);
    if (!tab || tab.kind !== "book" || !window.api?.openInNewWindow) {
      return;
    }

    await window.api.openInNewWindow({
      fileHash: tab.fileHash,
      fileName: tab.fileName,
      fileType: tab.fileType,
      filePath: tab.filePath,
      libraryDocumentId: tab.libraryDocumentId,
      pdfRenderer: tab.pdfRenderer,
      source: tab.source,
    });

    removeTab(tabId);
  }, [removeTab]);

  const updateTabBuffer = useCallback((tabId: string, buffer: ArrayBuffer) => {
    const tab = stateRef.current.tabs.find((candidate) => candidate.id === tabId);
    if (tab?.fileHash) {
      bookBufferCache.set(tab.fileHash, buffer);
    }

    commit((current) => replaceTab(current, tabId, (candidate) => ({
      ...candidate,
      buffer,
      isLoading: false,
      isResolved: true,
      loadError: undefined,
    })));
  }, [commit]);

  const updateTabTitle = useCallback((tabId: string, fileName: string) => {
    commit((current) => replaceTab(current, tabId, (tab) => (tab.fileName === fileName ? tab : { ...tab, fileName })));
  }, [commit]);

  const updateBookFile = useCallback<TabContextValue["updateBookFile"]>((fileHash, change) => {
    commit((current) => ({
      ...current,
      tabs: current.tabs.map((tab) => (tab.kind === "book" && tab.fileHash === fileHash ? { ...tab, ...change } : tab)),
    }));
  }, [commit]);

  const followWebNavigation = useCallback((tabId: string, url: string, title?: string) => {
    commit((current) => followWebNavigationInState(current, tabId, url, title));
  }, [commit]);

  const getTabById = useCallback(
    (tabId: string) => stateRef.current.tabs.find((tab) => tab.id === tabId),
    []
  );

  const hydrateTab = useCallback(async (tab: DocumentTab) => {
    const fileHash = tab.fileHash;
    // Only apply results while the tab still shows the same book.
    const update = (patch: (candidate: DocumentTab) => DocumentTab) =>
      commit((current) => replaceTab(current, tab.id, (candidate) => (candidate.fileHash === fileHash ? patch(candidate) : candidate)));

    const finish = () => {
      if (pendingLoadsRef.current.get(tab.id) === fileHash) pendingLoadsRef.current.delete(tab.id);
    };

    const cachedBuffer = bookBufferCache.get(fileHash);
    if (cachedBuffer) {
      update((candidate) => ({ ...candidate, buffer: cachedBuffer, isLoading: false, isResolved: true, loadError: undefined }));
      finish();
      return;
    }

    update((candidate) => ({ ...candidate, isLoading: true, loadError: undefined }));

    try {
      // PDFs and EPUBs are streamed from disk by their readers: only the
      // file's identity and location are needed, never its bytes.
      const reopened = await withinTime(window.api.openDocumentByHash(fileHash, tab.filePath, true), OPEN_LIMIT_MS, () => t("tabs:errors.loadFailed"));
      if (!reopened || "error" in reopened || !reopened.fileHash) {
        throw new Error(t("tabs:errors.reopenFailed"));
      }

      if (reopened.fileBuffer && reopened.fileType !== "pdf") {
        bookBufferCache.set(fileHash, reopened.fileBuffer);
      }

      update((candidate) => ({
        ...candidate,
        buffer: reopened.fileType === "pdf" ? undefined : reopened.fileBuffer,
        fileHash: reopened.fileHash,
        fileName: reopened.fileName || candidate.fileName,
        fileType: inferTabFileType(
          reopened.foundAt || reopened.filePath || candidate.filePath,
          reopened.fileName || candidate.fileName,
          candidate.fileType,
        ),
        filePath: reopened.foundAt || reopened.filePath || candidate.filePath,
        isLoading: false,
        isResolved: true,
        loadError: undefined,
      }));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t("tabs:errors.loadFailed");

      update((candidate) => ({ ...candidate, isLoading: false, loadError: message }));
    } finally {
      finish();
    }
  }, [commit, t]);

  // Load every visible book that has not been resolved yet (both split panes).
  useEffect(() => {
    if (hydrationPaused) return;
    for (const tabId of visibleTabIds) {
      const tab = tabs.find((candidate) => candidate.id === tabId);
      if (!tab || tab.kind !== "book" || tab.buffer || tab.isResolved || tab.loadError) continue;
      if (pendingLoadsRef.current.get(tab.id) === tab.fileHash) continue;
      pendingLoadsRef.current.set(tab.id, tab.fileHash);
      void hydrateTab(tab);
    }
  }, [hydrateTab, hydrationPaused, tabs, visibleTabIds]);

  const value = useMemo<TabContextValue>(() => ({
    scope,
    tabs,
    activeTabId,
    activeTab,
    splits,
    visibleTabIds,
    activeSplit,
    addTab,
    openLocation,
    openNewTab,
    removeTab,
    closeOtherTabs,
    setActiveTab,
    reorderTabs,
    goBack,
    goForward,
    dropTab,
    splitTab,
    unsplitTab,
    toggleSplit,
    setSplitRatio,
    swapSplit,
    detachTab,
    updateTabBuffer,
    updateTabTitle,
    updateBookFile,
    followWebNavigation,
    getTabById,
    openPdfFile,
    openEpubFile,
    openReadableFile,
  }), [
    activeSplit, activeTab, activeTabId, addTab, closeOtherTabs, detachTab, dropTab, followWebNavigation, getTabById, goBack, goForward,
    openEpubFile, openLocation, openNewTab, openPdfFile, openReadableFile, removeTab, reorderTabs, scope,
    setActiveTab, setSplitRatio, splitTab, splits, swapSplit, tabs, toggleSplit, unsplitTab, updateTabBuffer, updateTabTitle, updateBookFile,
    visibleTabIds,
  ]);

  return <TabContext.Provider value={value}>{children}</TabContext.Provider>;
}
