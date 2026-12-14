import { saveWebMode } from "./webMode";

/** Asks the reader to open a URL in one of its own tabs (handled by ReadingPage). */
export const OPEN_WEB_TAB_EVENT = "lyceum:open-web-tab";

export interface OpenWebTabDetail {
  url: string;
  title?: string;
}

/**
 * Opens a page inside Lyceum's browser tabs, as the live page (a web app such
 * as Google Translate is not an article). Falls back to the system browser
 * when no reader is mounted to take it (e.g. on the phone).
 */
export function openInAppBrowser(url: string, title?: string): void {
  saveWebMode(url, "live");
  const event = new CustomEvent<OpenWebTabDetail>(OPEN_WEB_TAB_EVENT, { detail: { url, title }, cancelable: true });
  const handled = !window.dispatchEvent(event);
  if (handled) return;
  const api = (window as unknown as { api?: { webOpenExternal?: (target: string) => Promise<unknown> } }).api;
  if (api?.webOpenExternal) void api.webOpenExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}
