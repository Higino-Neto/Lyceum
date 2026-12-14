import type { LiveHeading } from "./liveSelectionBridge";
import type { LiveTheme } from "./liveTheme";
import type { WebViewMode } from "./webMode";

/**
 * Runtime state of the web tabs on screen, shared between each tab's view
 * (which owns the `<webview>`) and the browser toolbar (mode switch, page
 * history, reload, zoom). A tiny external store: React reads it with
 * `useSyncExternalStore`; nothing here is persisted.
 */
export interface LivePageState {
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  zoom: number;
  theme: LiveTheme;
  /** The page's headings (null until the page reported them). */
  outline: LiveHeading[] | null;
  /** Index in `outline` of the heading the reader is in (-1 above the first). */
  heading: number;
}

export interface LivePageControls {
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  setZoom(zoom: number): void;
  setTheme(theme: LiveTheme): void;
  gotoHeading(index: number, label: string): void;
}

export interface WebTabEntry {
  /** null while the automatic choice is being made. */
  mode: WebViewMode | null;
  liveAvailable: boolean;
  setMode(mode: WebViewMode): void;
  live: (LivePageState & { controls: LivePageControls }) | null;
}

const entries = new Map<string, WebTabEntry>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeWebTabs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getWebTabEntry(tabId: string | null | undefined): WebTabEntry | null {
  return tabId ? entries.get(tabId) ?? null : null;
}

/** Replaces (or merges into) the entry of `tabId`; entries are immutable snapshots. */
export function setWebTabEntry(tabId: string, patch: Partial<WebTabEntry> & Pick<WebTabEntry, "setMode" | "liveAvailable">): void {
  const current = entries.get(tabId);
  entries.set(tabId, { mode: null, live: null, ...current, ...patch });
  emit();
}

export function updateLivePage(tabId: string, patch: Partial<LivePageState & { controls: LivePageControls }> | null): void {
  const current = entries.get(tabId);
  if (!current) return;
  if (patch === null) {
    if (current.live === null) return;
    entries.set(tabId, { ...current, live: null });
  } else {
    const base: LivePageState & { controls: LivePageControls } | null = current.live ?? (patch.controls ? {
      canGoBack: false, canGoForward: false, loading: false, zoom: 1, theme: "none", outline: null, heading: -1, controls: patch.controls,
    } : null);
    if (!base) return;
    const next = { ...base, ...patch };
    if (current.live && (Object.keys(patch) as Array<keyof typeof next>).every((key) => current.live![key] === next[key])) return;
    entries.set(tabId, { ...current, live: next });
  }
  emit();
}

export function removeWebTabEntry(tabId: string): void {
  if (entries.delete(tabId)) emit();
}

/* ── Favicons of web tabs (data URLs; the app's CSP blocks remote images) ── */

const favicons = new Map<string, string>();

export function getTabFavicon(tabId: string): string | null {
  return favicons.get(tabId) ?? null;
}

export function setTabFavicon(tabId: string, dataUrl: string | null): void {
  if ((favicons.get(tabId) ?? null) === dataUrl) return;
  if (dataUrl) favicons.set(tabId, dataUrl);
  else favicons.delete(tabId);
  emit();
}

/* ── Chapter panel of web tabs (one preference for all of them, like the PDF one) ── */

const CHAPTERS_OPEN_KEY = "lyceum_web-chapters-open";
let chaptersOpen = (() => {
  try {
    return localStorage.getItem(CHAPTERS_OPEN_KEY) === "true";
  } catch {
    return false;
  }
})();

export function getWebChaptersOpen(): boolean {
  return chaptersOpen;
}

export function setWebChaptersOpen(open: boolean): void {
  if (chaptersOpen === open) return;
  chaptersOpen = open;
  try {
    localStorage.setItem(CHAPTERS_OPEN_KEY, String(open));
  } catch {
    // Preference only.
  }
  emit();
}
