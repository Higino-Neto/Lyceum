import { useSyncExternalStore } from "react";
import { getWebTabEntry, subscribeWebTabs, type WebTabEntry, getWebChaptersOpen, setWebChaptersOpen } from "../../../../../features/reader-tabs/web/webTabStore";

/** Live pages need the desktop shell (`<webview>` + the main-process bridge). */
export function isLiveWebAvailable(): boolean {
  return typeof window !== "undefined"
    && typeof window.api?.onWebLiveEvent === "function"
    && typeof window.api?.webLiveCommand === "function";
}

/** Runtime state of a web tab (mode, live page history/zoom), for the toolbar. */
export function useWebTabEntry(tabId: string | null | undefined): WebTabEntry | null {
  return useSyncExternalStore(subscribeWebTabs, () => getWebTabEntry(tabId), () => null);
}

/** Whether the chapter panel of web tabs is open, and its setter. */
export function useWebChaptersOpen(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(subscribeWebTabs, getWebChaptersOpen, () => false);
  return [open, setWebChaptersOpen];
}

/**
 * Back/forward inside a live page's own history when it has one; returns
 * false so the caller falls back to the tab history.
 */
export function navigateLiveHistory(tabId: string | null | undefined, direction: "back" | "forward"): boolean {
  const entry = getWebTabEntry(tabId);
  const live = entry?.mode === "live" ? entry.live : null;
  if (!live) return false;
  if (direction === "back" && live.canGoBack) {
    live.controls.goBack();
    return true;
  }
  if (direction === "forward" && live.canGoForward) {
    live.controls.goForward();
    return true;
  }
  return false;
}

/** Minimal surface of Electron's `<webview>` element used by the live view. */
export interface LiveWebviewElement extends HTMLElement {
  src: string;
  loadURL(url: string): Promise<void>;
  getURL(): string;
  getTitle(): string;
  getWebContentsId(): number;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  isLoading(): boolean;
  setZoomFactor(factor: number): void;
  insertCSS(css: string): Promise<string>;
  removeInsertedCSS(key: string): Promise<void>;
  copy(): void;
  focus(): void;
}
