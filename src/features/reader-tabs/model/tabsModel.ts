import type { DocumentTab, SplitPair, TabLocation } from "../../../types/DocumentTab";
import { webLocationKey } from "../../../core/reader/webLinks";

/**
 * Pure state transitions for the reading "browser". The React context owns
 * side effects (file loading, persistence, windows); everything about which
 * tabs exist, which are visible and how they are paired lives here so it can
 * be unit tested without rendering.
 */
export interface TabsState {
  tabs: DocumentTab[];
  activeTabId: string | null;
  splits: SplitPair[];
  /** Most recently activated tab ids, newest first. */
  recent: string[];
}

export type DropZone = "left" | "right" | "center";
export type SplitSide = "left" | "right";

export const HISTORY_LIMIT = 20;
export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;

export const EMPTY_TABS_STATE: TabsState = { tabs: [], activeTabId: null, splits: [], recent: [] };

export function generateTabId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function toLocation(tab: TabLocation): TabLocation {
  return {
    kind: tab.kind,
    fileHash: tab.fileHash,
    fileName: tab.fileName,
    fileType: tab.fileType,
    filePath: tab.filePath,
    libraryDocumentId: tab.libraryDocumentId,
    pdfRenderer: tab.pdfRenderer,
    source: tab.source,
    url: tab.url,
  };
}

/** Two locations show the same content (same book, same page URL, or both new tabs). */
export function isSameLocation(left: TabLocation, right: TabLocation): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "newtab" || left.kind === "notes") return true;
  if (left.kind === "web") return left.url === right.url;
  return left.fileHash === right.fileHash && left.fileType === right.fileType;
}

/** Runtime fields reset whenever a tab starts showing a different location. */
function withLocation(tab: DocumentTab, location: TabLocation, buffer?: ArrayBuffer): DocumentTab {
  return {
    ...tab,
    ...toLocation(location),
    buffer,
    isLoading: false,
    isResolved: location.kind !== "book" || location.fileType === "lyceum" || Boolean(buffer) || location.fileType === "pdf",
    loadError: undefined,
  };
}

export function createTab(
  location: TabLocation,
  options: { id?: string; buffer?: ArrayBuffer; back?: TabLocation[]; forward?: TabLocation[]; restored?: boolean } = {},
): DocumentTab {
  const base: DocumentTab = {
    ...toLocation(location),
    id: options.id ?? generateTabId(),
    position: 0,
    isActive: false,
    back: options.back ?? [],
    forward: options.forward ?? [],
  };
  const tab = withLocation(base, location, options.buffer);
  // Restored book tabs reopen their file lazily, when they first become visible.
  if (options.restored && location.kind === "book" && location.fileType !== "lyceum" && !options.buffer) {
    return { ...tab, isResolved: false, isLoading: location.fileType === "pdf" };
  }
  if (location.kind === "book" && location.fileType === "epub" && !options.buffer) {
    return { ...tab, isResolved: false, isLoading: true };
  }
  return tab;
}

export function findSplit(splits: SplitPair[], tabId: string | null | undefined): SplitPair | undefined {
  if (!tabId) return undefined;
  return splits.find((pair) => pair.leftId === tabId || pair.rightId === tabId);
}

export function splitPartner(splits: SplitPair[], tabId: string): string | undefined {
  const pair = findSplit(splits, tabId);
  if (!pair) return undefined;
  return pair.leftId === tabId ? pair.rightId : pair.leftId;
}

/** Ids of the tabs on screen, left to right. */
export function getVisibleTabIds(state: Pick<TabsState, "activeTabId" | "splits">): string[] {
  if (!state.activeTabId) return [];
  const pair = findSplit(state.splits, state.activeTabId);
  return pair ? [pair.leftId, pair.rightId] : [state.activeTabId];
}

function pushRecent(recent: string[], tabId: string): string[] {
  return [tabId, ...recent.filter((id) => id !== tabId)];
}

function syncFlags(tabs: DocumentTab[], activeTabId: string | null): DocumentTab[] {
  let changed = false;
  const next = tabs.map((tab, index) => {
    const isActive = tab.id === activeTabId;
    if (tab.position === index && tab.isActive === isActive) return tab;
    changed = true;
    return { ...tab, position: index, isActive };
  });
  return changed ? next : tabs;
}

/**
 * Drops pairs that reference missing tabs or reuse a tab, and keeps each
 * pair adjacent in the strip (right directly after left) so a split reads
 * as one unit.
 */
export function normalizeState(state: TabsState): TabsState {
  const ids = new Set(state.tabs.map((tab) => tab.id));
  const used = new Set<string>();
  const splits: SplitPair[] = [];
  for (const pair of state.splits) {
    if (pair.leftId === pair.rightId) continue;
    if (!ids.has(pair.leftId) || !ids.has(pair.rightId)) continue;
    if (used.has(pair.leftId) || used.has(pair.rightId)) continue;
    used.add(pair.leftId);
    used.add(pair.rightId);
    splits.push({ ...pair, ratio: clampSplitRatio(pair.ratio) });
  }

  const rightIds = new Set(splits.map((pair) => pair.rightId));
  const byId = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const ordered: DocumentTab[] = [];
  for (const tab of state.tabs) {
    if (rightIds.has(tab.id)) continue;
    ordered.push(tab);
    const pair = splits.find((candidate) => candidate.leftId === tab.id);
    if (pair) ordered.push(byId.get(pair.rightId)!);
  }

  const activeTabId = state.activeTabId && ids.has(state.activeTabId)
    ? state.activeTabId
    : state.recent.find((id) => ids.has(id)) ?? ordered[ordered.length - 1]?.id ?? null;
  const recent = state.recent.filter((id) => ids.has(id));

  return { tabs: syncFlags(ordered, activeTabId), activeTabId, splits, recent };
}

export function activateTab(state: TabsState, tabId: string): TabsState {
  if (!state.tabs.some((tab) => tab.id === tabId)) return state;
  return normalizeState({ ...state, activeTabId: tabId, recent: pushRecent(state.recent, tabId) });
}

export function insertTab(state: TabsState, tab: DocumentTab, options: { activate?: boolean; afterId?: string | null } = {}): TabsState {
  const tabs = [...state.tabs];
  const anchorIndex = options.afterId ? tabs.findIndex((candidate) => candidate.id === options.afterId) : -1;
  if (anchorIndex >= 0) {
    // Never insert between the two halves of a split.
    const partner = splitPartner(state.splits, options.afterId!);
    const partnerIndex = partner ? tabs.findIndex((candidate) => candidate.id === partner) : -1;
    tabs.splice(Math.max(anchorIndex, partnerIndex) + 1, 0, tab);
  } else {
    tabs.push(tab);
  }
  const next = { ...state, tabs };
  return options.activate === false ? normalizeState(next) : activateTab(next, tab.id);
}

export function closeTab(state: TabsState, tabId: string): TabsState {
  const index = state.tabs.findIndex((tab) => tab.id === tabId);
  if (index === -1) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== tabId);
  const splits = state.splits.filter((pair) => pair.leftId !== tabId && pair.rightId !== tabId);
  let activeTabId = state.activeTabId;
  if (activeTabId === tabId) {
    // Like a browser: the split partner if any, otherwise the right neighbour.
    activeTabId = splitPartner(state.splits, tabId) ?? tabs[index]?.id ?? tabs[index - 1]?.id ?? null;
  }
  const recent = state.recent.filter((id) => id !== tabId);
  return normalizeState({ tabs, splits, activeTabId, recent: activeTabId ? pushRecent(recent, activeTabId) : recent });
}

export function closeOtherTabs(state: TabsState, keepId: string): TabsState {
  if (!state.tabs.some((tab) => tab.id === keepId)) return state;
  return normalizeState({
    tabs: state.tabs.filter((tab) => tab.id === keepId),
    splits: [],
    activeTabId: keepId,
    recent: [keepId],
  });
}

/** Swaps the two sides of the split `tabId` is in (the divider keeps its place on screen). */
export function swapSplitSides(state: TabsState, tabId: string): TabsState {
  const pair = findSplit(state.splits, tabId);
  if (!pair) return state;
  return normalizeState({
    ...state,
    splits: state.splits.map((candidate) => (candidate === pair
      ? { leftId: pair.rightId, rightId: pair.leftId, ratio: clampSplitRatio(1 - pair.ratio) }
      : candidate)),
  });
}

/** Moves `activeId` to `overId`'s slot; a split pair moves as one block. */
export function reorderTabs(state: TabsState, activeId: string, overId: string): TabsState {
  if (activeId === overId) return state;
  const block = (id: string) => {
    const pair = findSplit(state.splits, id);
    return pair ? [pair.leftId, pair.rightId] : [id];
  };
  const moving = block(activeId);
  // Dropping one half of a split on the other half swaps their sides.
  if (moving.includes(overId)) return swapSplitSides(state, activeId);
  const oldIndex = state.tabs.findIndex((tab) => tab.id === moving[0]);
  const overIndex = state.tabs.findIndex((tab) => tab.id === overId);
  if (oldIndex === -1 || overIndex === -1) return state;

  const movingTabs = state.tabs.filter((tab) => moving.includes(tab.id));
  const rest = state.tabs.filter((tab) => !moving.includes(tab.id));
  const target = block(overId);
  const anchor = rest.findIndex((tab) => tab.id === (overIndex > oldIndex ? target[target.length - 1] : target[0]));
  const insertAt = overIndex > oldIndex ? anchor + 1 : anchor;
  rest.splice(insertAt, 0, ...movingTabs);
  return normalizeState({ ...state, tabs: rest });
}

/**
 * Shows `secondaryId` next to `primaryId`, on `side`. Either tab leaves any
 * split it was in. The secondary tab becomes active (focused).
 */
export function createSplit(state: TabsState, primaryId: string, secondaryId: string, side: SplitSide, ratio = 0.5): TabsState {
  if (primaryId === secondaryId) return state;
  const ids = new Set(state.tabs.map((tab) => tab.id));
  if (!ids.has(primaryId) || !ids.has(secondaryId)) return state;
  const splits = state.splits.filter((pair) => ![pair.leftId, pair.rightId].some((id) => id === primaryId || id === secondaryId));
  const pair: SplitPair = side === "right"
    ? { leftId: primaryId, rightId: secondaryId, ratio }
    : { leftId: secondaryId, rightId: primaryId, ratio };
  return activateTab({ ...state, splits: [...splits, pair] }, secondaryId);
}

export function unsplitTab(state: TabsState, tabId: string): TabsState {
  const pair = findSplit(state.splits, tabId);
  if (!pair) return state;
  return normalizeState({ ...state, splits: state.splits.filter((candidate) => candidate !== pair) });
}

export function setSplitRatio(state: TabsState, tabId: string, ratio: number): TabsState {
  const pair = findSplit(state.splits, tabId);
  if (!pair) return state;
  const clamped = clampSplitRatio(ratio);
  if (clamped === pair.ratio) return state;
  return { ...state, splits: state.splits.map((candidate) => (candidate === pair ? { ...candidate, ratio: clamped } : candidate)) };
}

/** Most recently used tab other than `excluded`, falling back to a neighbour. */
function pickPartner(state: TabsState, excluded: string[]): string | undefined {
  const recent = state.recent.find((id) => !excluded.includes(id) && state.tabs.some((tab) => tab.id === id));
  return recent ?? state.tabs.find((tab) => !excluded.includes(tab.id))?.id;
}

/** Result of dropping a dragged tab on the reading area. */
export function dropTabOnZone(state: TabsState, draggedId: string, zone: DropZone): TabsState {
  if (!state.tabs.some((tab) => tab.id === draggedId)) return state;
  if (zone === "center") return activateTab(unsplitTab(state, draggedId), draggedId);

  const [leftId, rightId] = getVisibleTabIds(state);
  if (leftId && rightId) {
    const visible = [leftId, rightId];
    if (visible.includes(draggedId)) {
      const currentSide: SplitSide = draggedId === leftId ? "left" : "right";
      if (currentSide === zone) return activateTab(state, draggedId);
      const pair = findSplit(state.splits, draggedId)!;
      return activateTab({
        ...state,
        splits: state.splits.map((candidate) => (candidate === pair ? { ...pair, leftId: pair.rightId, rightId: pair.leftId, ratio: 1 - pair.ratio } : candidate)),
      }, draggedId);
    }
    const stay = zone === "left" ? rightId : leftId;
    const ratio = findSplit(state.splits, stay)?.ratio ?? 0.5;
    return createSplit(state, stay, draggedId, zone, ratio);
  }

  const shown = leftId;
  const primary = shown && shown !== draggedId ? shown : pickPartner(state, [draggedId]);
  if (!primary) return state;
  return createSplit(state, primary, draggedId, zone);
}

/**
 * Opens `location` in an existing tab, pushing the current page to its
 * history. With `replace` the current page is swapped without a history
 * entry (e.g. a paper link that resolved to its PDF).
 */
export function navigateTab(
  state: TabsState,
  tabId: string,
  location: TabLocation,
  buffer?: ArrayBuffer,
  options: { replace?: boolean } = {},
): TabsState {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return state;
  if (isSameLocation(tab, location)) {
    return replaceTab(state, tabId, (current) => (buffer ? { ...current, buffer, isResolved: true, isLoading: false } : current));
  }
  const skipHistory = options.replace || (tab.kind === "newtab" && tab.back.length === 0);
  const back = skipHistory ? tab.back : [...tab.back, toLocation(tab)].slice(-HISTORY_LIMIT);
  return replaceTab(state, tabId, (current) => ({ ...withLocation(current, location, buffer), back, forward: [] }));
}

export function goBack(state: TabsState, tabId: string): TabsState {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  const previous = tab?.back[tab.back.length - 1];
  if (!tab || !previous) return state;
  return replaceTab(state, tabId, (current) => ({
    ...withLocation(current, previous),
    back: current.back.slice(0, -1),
    forward: [toLocation(current), ...current.forward].slice(0, HISTORY_LIMIT),
  }));
}

export function goForward(state: TabsState, tabId: string): TabsState {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  const next = tab?.forward[0];
  if (!tab || !next) return state;
  return replaceTab(state, tabId, (current) => ({
    ...withLocation(current, next),
    back: [...current.back, toLocation(current)].slice(-HISTORY_LIMIT),
    forward: current.forward.slice(1),
  }));
}

export function replaceTab(state: TabsState, tabId: string, update: (tab: DocumentTab) => DocumentTab): TabsState {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId) return tab;
    const next = update(tab);
    if (next !== tab) changed = true;
    return next;
  });
  return changed ? { ...state, tabs } : state;
}

/** Applies `update` to every tab currently showing `fileHash`. */
export function updateTabsByHash(state: TabsState, fileHash: string, update: (tab: DocumentTab) => DocumentTab): TabsState {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    if (tab.fileHash !== fileHash) return tab;
    const next = update(tab);
    if (next !== tab) changed = true;
    return next;
  });
  return changed ? { ...state, tabs } : state;
}

/** The file of a book changed: its tabs, and their history, are of the new one. */
export function replaceBookFile(state: TabsState, from: string, to: string): TabsState {
  const moved = <T extends TabLocation>(location: T): T => (location.kind === "book" && location.fileHash === from ? { ...location, fileHash: to } : location);
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    const shown = moved(tab);
    const back = tab.back.map(moved);
    const forward = tab.forward.map(moved);
    if (shown === tab && back.every((item, index) => item === tab.back[index]) && forward.every((item, index) => item === tab.forward[index])) return tab;
    changed = true;
    return { ...shown, back, forward, ...(shown === tab ? {} : { buffer: undefined, isResolved: false, loadError: undefined }) };
  });
  return changed ? { ...state, tabs } : state;
}

export function findTabByLocation(state: TabsState, location: TabLocation): DocumentTab | undefined {
  if (location.kind === "newtab") return undefined;
  return state.tabs.find((tab) => isSameLocation(tab, location));
}

/**
 * Drops decoded buffers of tabs that are neither visible nor among the
 * `limit` most recently used, so memory stays bounded however many tabs are
 * open.
 */
export function evictBuffers(state: TabsState, limit: number): TabsState {
  const keep = new Set(getVisibleTabIds(state));
  for (const id of state.recent) {
    if (keep.size >= limit) break;
    keep.add(id);
  }
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    if (tab.buffer && !keep.has(tab.id)) {
      changed = true;
      // EPUBs render from the buffer: mark the tab unresolved so it reopens
      // (from the buffer cache or disk) when it is focused again, instead of
      // showing a spinner forever. PDFs stream from disk and stay resolved.
      return tab.fileType === "pdf"
        ? { ...tab, buffer: undefined }
        : { ...tab, buffer: undefined, isResolved: false };
    }
    return tab;
  });
  return changed ? { ...state, tabs } : state;
}

/**
 * Follows a navigation that happened inside a live web page: the tab now
 * shows `url` (and `title`), without a tab-history entry — the page keeps its
 * own back/forward list. No-op for other kinds of tabs.
 */
export function followWebNavigation(state: TabsState, tabId: string, url: string, title?: string): TabsState {
  return replaceTab(state, tabId, (tab) => {
    if (tab.kind !== "web") return tab;
    const fileName = title?.trim() || (tab.url === url ? tab.fileName : url);
    if (tab.url === url && tab.fileName === fileName) return tab;
    return { ...tab, url, fileHash: webLocationKey(url), fileName };
  });
}
