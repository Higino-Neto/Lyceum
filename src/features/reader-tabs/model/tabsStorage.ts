import type {
  DocumentTab,
  FileType,
  PdfRenderer,
  PersistedDocumentTab,
  SplitPair,
  TabKind,
  TabLocation,
} from "../../../types/DocumentTab";
import { webLocationKey } from "../../../core/reader/webLinks";
import { clampSplitRatio, createTab, HISTORY_LIMIT, normalizeState, toLocation, type TabsState } from "./tabsModel";

export const TABS_STORAGE_KEY = "lyceum_document_tabs";
const STORAGE_VERSION = 2;

interface PersistedTabsStateV2 {
  version: typeof STORAGE_VERSION;
  tabs: PersistedDocumentTab[];
  activeTabId: string | null;
  splits: SplitPair[];
}

const FILE_TYPES: FileType[] = ["pdf", "epub", "lyceum"];
const TAB_KINDS: TabKind[] = ["book", "newtab", "web", "notes"];

// PDF.js is the only renderer; older values fall back to it.
const PDF_RENDERER: PdfRenderer = "pdfjs";

/** Validates one stored location; v1 entries have no `kind` and are books. */
export function normalizeLocation(raw: unknown): TabLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<TabLocation>;
  const kind: TabKind = TAB_KINDS.includes(value.kind as TabKind) ? (value.kind as TabKind) : "book";
  const fileType = FILE_TYPES.includes(value.fileType as FileType) ? (value.fileType as FileType) : null;
  const fileName = typeof value.fileName === "string" ? value.fileName : "";

  if (kind === "newtab" || kind === "notes") {
    return { kind, fileHash: "", fileName, fileType: fileType ?? "pdf", source: "local" };
  }
  if (kind === "web") {
    if (typeof value.url !== "string" || !/^https?:\/\//i.test(value.url)) return null;
    return { kind, fileHash: webLocationKey(value.url), fileName: fileName || value.url, fileType: fileType ?? "pdf", source: "local", url: value.url };
  }
  if (typeof value.fileHash !== "string" || !value.fileHash || !fileType || !fileName) return null;
  return {
    kind,
    fileHash: value.fileHash,
    fileName,
    fileType,
    filePath: typeof value.filePath === "string" ? value.filePath : undefined,
    libraryDocumentId: typeof value.libraryDocumentId === "string" ? value.libraryDocumentId : undefined,
    pdfRenderer: fileType === "pdf" ? PDF_RENDERER : undefined,
    source: value.source === "library" ? "library" : "local",
  };
}

function normalizeHistory(raw: unknown, keep: "first" | "last"): TabLocation[] {
  if (!Array.isArray(raw)) return [];
  const entries = raw.map(normalizeLocation).filter((entry): entry is TabLocation => entry !== null);
  return keep === "last" ? entries.slice(-HISTORY_LIMIT) : entries.slice(0, HISTORY_LIMIT);
}

/** Parses the stored value of either version into a normalized state. */
export function parseStoredTabs(stored: string | null): TabsState {
  const empty: TabsState = { tabs: [], activeTabId: null, splits: [], recent: [] };
  if (!stored) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return empty;
  }

  const container = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Partial<PersistedTabsStateV2> & { tabs?: unknown })
    : null;
  const rawTabs: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(container?.tabs) ? container.tabs : [];

  const seen = new Set<string>();
  const tabs: DocumentTab[] = rawTabs
    .map((raw, index) => ({ raw: raw as Partial<PersistedDocumentTab> & { isActive?: boolean }, index }))
    .sort((left, right) => (left.raw?.position ?? left.index) - (right.raw?.position ?? right.index))
    .flatMap(({ raw }) => {
      const location = normalizeLocation(raw);
      if (!location || typeof raw.id !== "string" || seen.has(raw.id)) return [];
      seen.add(raw.id);
      return [createTab(location, {
        id: raw.id,
        restored: true,
        back: normalizeHistory(raw.back, "last"),
        forward: normalizeHistory(raw.forward, "first"),
      })];
    });

  const legacyActive = Array.isArray(parsed)
    ? (parsed as Array<{ id?: string; isActive?: boolean }>).find((tab) => tab?.isActive)?.id
    : undefined;
  const requestedActive = typeof container?.activeTabId === "string" ? container.activeTabId : legacyActive;
  const activeTabId = tabs.some((tab) => tab.id === requestedActive) ? requestedActive! : tabs[0]?.id ?? null;
  const splits = Array.isArray(container?.splits)
    ? container.splits
      .filter((pair): pair is SplitPair => Boolean(pair) && typeof pair.leftId === "string" && typeof pair.rightId === "string")
      .map((pair) => ({ leftId: pair.leftId, rightId: pair.rightId, ratio: clampSplitRatio(Number(pair.ratio)) }))
    : [];

  return normalizeState({ tabs, activeTabId, splits, recent: activeTabId ? [activeTabId] : [] });
}

export function serializeTabs(state: TabsState): string {
  const value: PersistedTabsStateV2 = {
    version: STORAGE_VERSION,
    tabs: state.tabs.map((tab, index) => ({
      ...toLocation(tab),
      id: tab.id,
      position: index,
      back: tab.back.slice(-HISTORY_LIMIT),
      forward: tab.forward.slice(0, HISTORY_LIMIT),
    })),
    activeTabId: state.activeTabId,
    splits: state.splits,
  };
  return JSON.stringify(value);
}

export function loadTabsFromStorage(): TabsState {
  try {
    return parseStoredTabs(localStorage.getItem(TABS_STORAGE_KEY));
  } catch (error) {
    console.warn("Failed to load tabs from storage:", error);
    return parseStoredTabs(null);
  }
}

export function saveTabsToStorage(state: TabsState): void {
  try {
    localStorage.setItem(TABS_STORAGE_KEY, serializeTabs(state));
  } catch (error) {
    console.warn("Failed to save tabs to storage:", error);
  }
}
