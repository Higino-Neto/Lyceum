/**
 * Pure rules for the live web pages of reader tabs (`<webview>` guests).
 * Kept free of Electron imports so they are unit tested directly; the wiring
 * lives in web-live-host.ts.
 */
import { isLiveWebUrl, WEB_READER_PARTITION } from "../../src/core/reader/webNavigationPolicy";

/** The subset of `WebPreferences` a `will-attach-webview` handler may rewrite. */
export interface MutableWebPreferences {
  [key: string]: unknown;
  preload?: string;
  partition?: string;
  sandbox?: boolean;
  contextIsolation?: boolean;
  nodeIntegration?: boolean;
  nodeIntegrationInSubFrames?: boolean;
  nodeIntegrationInWorker?: boolean;
  webSecurity?: boolean;
  allowRunningInsecureContent?: boolean;
  webviewTag?: boolean;
  javascript?: boolean;
  plugins?: boolean;
  experimentalFeatures?: boolean;
  enableBlinkFeatures?: string;
  safeDialogs?: boolean;
  navigateOnDragDrop?: boolean;
  autoplayPolicy?: string;
  disablePopups?: boolean;
  spellcheck?: boolean;
}

export interface WebviewAttachParams {
  [key: string]: unknown;
  src?: string;
  partition?: string;
  preload?: string;
  allowpopups?: string | boolean;
  nodeintegration?: string | boolean;
  nodeintegrationinsubframes?: string | boolean;
  plugins?: string | boolean;
  disablewebsecurity?: string | boolean;
  webpreferences?: string;
}

/** App windows that may embed live pages: our own renderer, never a remote page. */
export function isTrustedEmbedderUrl(url: string, devServerUrl?: string | null): boolean {
  if (url.startsWith("file://")) return true;
  if (!devServerUrl) return false;
  try {
    return new URL(url).origin === new URL(devServerUrl).origin;
  } catch {
    return false;
  }
}

/**
 * Rewrites the guest's preferences to the hardened set and reports whether
 * the webview may attach at all. Whatever the embedding page asked for
 * (preload scripts, node integration, popups, another partition) is dropped.
 */
export function hardenWebviewAttach(webPreferences: MutableWebPreferences, params: WebviewAttachParams): boolean {
  // Never run a page-supplied preload: it would get Node-level privileges.
  delete webPreferences.preload;
  delete (webPreferences as Record<string, unknown>).preloadURL;
  delete webPreferences.enableBlinkFeatures;
  delete params.preload;
  delete params.webpreferences;

  Object.assign(webPreferences, {
    partition: WEB_READER_PARTITION,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    javascript: true,
    plugins: false,
    experimentalFeatures: false,
    safeDialogs: true,
    navigateOnDragDrop: false,
    autoplayPolicy: "document-user-activation-required",
    // Popups must reach the guest's window-open handler (web-live-host.ts),
    // which always denies them and reopens http(s) links as Lyceum tabs.
    // With popups disabled Electron drops them first and target=_blank
    // links silently do nothing. No BrowserWindow is ever created for them.
    disablePopups: false,
  } satisfies MutableWebPreferences);

  params.partition = WEB_READER_PARTITION;
  params.allowpopups = false;
  params.nodeintegration = false;
  params.nodeintegrationinsubframes = false;
  params.plugins = false;
  params.disablewebsecurity = false;

  return isLiveWebUrl(params.src);
}

/** Session permissions a live page may get; everything else is refused. */
const ALLOWED_PERMISSIONS = new Set([
  // "Copy" buttons on code cells (Jupyter Book, Quarto) write plain text.
  "clipboard-sanitized-write",
]);

export function isAllowedLivePermission(permission: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission);
}

/**
 * The browser user agent without the "Electron/x" and app tokens: many sites
 * (and sign-in pages) refuse or degrade unknown embedded browsers.
 */
export function browserLikeUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s?Electron\/\S+/g, "")
    .replace(/\s?lyceum\/\S+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
