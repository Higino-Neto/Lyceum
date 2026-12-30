/**
 * Live web pages in reader tabs ("Página" mode): every `<webview>` guest is
 * hardened before it attaches, kept on http(s), denied popups, permissions
 * and downloads (PDFs open as PDF tabs instead), and gets the isolated-world
 * selection bridge. The page never sees a preload, `window.api` or IPC.
 */
import electron, { type Event as ElectronEvent, type WebContents } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyLiveNavigation,
  classifyLiveSubframeNavigation,
  isPdfDownload,
} from "../../src/core/reader/webNavigationPolicy";
import {
  buildLiveBridgeScript,
  buildGotoHeadingScript,
  buildRestoreScript,
  CLEAR_SELECTION_SCRIPT,
  createBridgeNonce,
  LIVE_BRIDGE_WORLD_ID,
  parseLiveBridgeMessage,
} from "../../src/features/reader-tabs/web/liveSelectionBridge";
import {
  WEB_LIVE_EVENT_CHANNEL,
  type WebLiveCommand,
  type WebLiveHostEvent,
} from "../../src/features/reader-tabs/web/liveHostEvents";
import { hardenWebviewAttach, isTrustedEmbedderUrl, type MutableWebPreferences, type WebviewAttachParams } from "./web-live-guard";
import { readingShortcutFor, zoomActionFor } from "../app/reader-input";
import { isPdfBytes, isPdfContentType, WEB_FETCH_TIMEOUT_MS, WEB_PDF_MAX_BYTES } from "./web-reader";
import { storeWebPaper, webReaderSession } from "./web-reader-host";

const { app, BrowserWindow, shell } = electron;

const nonces = new WeakMap<WebContents, string>();

function sendToEmbedder(guest: WebContents, event: WebLiveHostEvent): void {
  const host = guest.hostWebContents;
  if (!host || host.isDestroyed()) return;
  host.send(WEB_LIVE_EVENT_CHANNEL, guest.id, event);
}

function injectBridge(guest: WebContents): void {
  const nonce = nonces.get(guest);
  if (!nonce || guest.isDestroyed()) return;
  void guest.executeJavaScriptInIsolatedWorld(LIVE_BRIDGE_WORLD_ID, [{ code: buildLiveBridgeScript(nonce) }]).catch(() => undefined);
}

function blockOrOpenExternally(event: ElectronEvent, url: string, decision: "allow" | "external" | "block"): void {
  if (decision === "allow") return;
  event.preventDefault();
  if (decision === "external") void shell.openExternal(url).catch(() => undefined);
}

function configureGuest(guest: WebContents): void {
  const nonce = createBridgeNonce(crypto.randomBytes(16));
  nonces.set(guest, nonce);

  // Popups become Lyceum tabs (or the OS handler for mail/phone links).
  guest.setWindowOpenHandler(({ url, disposition }) => {
    const decision = classifyLiveNavigation(url);
    if (decision === "allow") sendToEmbedder(guest, { type: "open-url", url, background: disposition === "background-tab" });
    else if (decision === "external") void shell.openExternal(url).catch(() => undefined);
    return { action: "deny" };
  });

  guest.on("will-frame-navigate", (details) => {
    const decision = details.isMainFrame ? classifyLiveNavigation(details.url) : classifyLiveSubframeNavigation(details.url);
    blockOrOpenExternally(details, details.url, decision);
  });
  guest.on("will-redirect", (details) => {
    const decision = details.isMainFrame ? classifyLiveNavigation(details.url) : classifyLiveSubframeNavigation(details.url);
    if (decision !== "allow") details.preventDefault();
  });
  // A guest must never host nested webviews of its own.
  guest.on("will-attach-webview", (event) => event.preventDefault());

  guest.on("dom-ready", () => injectBridge(guest));

  guest.on("console-message", (_event, _level, message) => {
    const parsed = parseLiveBridgeMessage(message, nonce);
    if (parsed) sendToEmbedder(guest, parsed);
  });

  // Reader shortcuts keep working while the page has focus; zoom is per tab.
  guest.on("before-input-event", (event, input) => {
    const zoom = zoomActionFor(input);
    if (zoom?.kind === "zoom") {
      event.preventDefault();
      sendToEmbedder(guest, { type: "zoom", action: zoom.action });
      return;
    }
    const host = guest.hostWebContents;
    const window = host ? BrowserWindow.fromWebContents(host) : null;
    const shortcut = readingShortcutFor(input, window?.isFullScreen() ?? false);
    if (shortcut?.kind === "shortcut" && host && !host.isDestroyed()) {
      event.preventDefault();
      host.send("reading-shortcut", shortcut.payload);
    }
  });
}

function isLiveGuest(contents: WebContents | null | undefined): contents is WebContents {
  return Boolean(contents && !contents.isDestroyed() && contents.getType() === "webview" && contents.hostWebContents);
}

/** Downloads from live pages: PDFs open as PDF tabs, anything else is refused. */
function handleDownload(event: ElectronEvent, item: Electron.DownloadItem, contents: WebContents | undefined): void {
  if (!isLiveGuest(contents)) {
    // Hidden render windows and fetches never download anything.
    event.preventDefault();
    return;
  }
  const guest = contents;
  const fileName = item.getFilename() || "download";
  if (!isPdfDownload(item.getMimeType(), fileName, item.getURL())) {
    event.preventDefault();
    sendToEmbedder(guest, { type: "download-blocked", fileName: fileName.slice(0, 200) });
    return;
  }
  const total = item.getTotalBytes();
  if (total > WEB_PDF_MAX_BYTES) {
    event.preventDefault();
    sendToEmbedder(guest, { type: "download-failed" });
    return;
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-web-pdf-"));
  const target = path.join(directory, "paper.pdf");
  item.setSavePath(target);
  item.on("updated", () => {
    if (item.getReceivedBytes() > WEB_PDF_MAX_BYTES) item.cancel();
  });
  item.once("done", (_doneEvent, state) => {
    void (async () => {
      try {
        if (state !== "completed") throw new Error(state);
        const bytes = await fs.promises.readFile(target);
        const document = await storeWebPaper(bytes, fileStem(fileName));
        if (!document) throw new Error("unreadable");
        if (!guest.isDestroyed()) sendToEmbedder(guest, { type: "pdf", document });
      } catch {
        if (!guest.isDestroyed()) sendToEmbedder(guest, { type: "download-failed" });
      } finally {
        await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => undefined);
      }
    })();
  });
}

function fileStem(name: string): string {
  return name.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 120) || "paper";
}

/** A link from a live page to a PDF: fetch it (with the page's cookies) and open it as a PDF tab. */
async function openPdfFromUrl(guest: WebContents, url: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEB_FETCH_TIMEOUT_MS * 3);
  try {
    const response = await webReaderSession().fetch(url, { signal: controller.signal, credentials: "include", headers: { Accept: "application/pdf,*/*;q=0.8" } });
    if (!response.ok || !response.body) throw new Error(String(response.status));
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > WEB_PDF_MAX_BYTES) throw new Error("tooLarge");
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    if (!isPdfBytes(bytes)) throw new Error("notPdf");
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "paper");
    const document = await storeWebPaper(bytes, fileStem(name));
    if (!document) throw new Error("unreadable");
    if (!guest.isDestroyed()) sendToEmbedder(guest, { type: "pdf", document });
  } catch {
    if (!guest.isDestroyed()) sendToEmbedder(guest, { type: "download-failed" });
  } finally {
    clearTimeout(timer);
  }
}

function headerValue(headers: Record<string, string[] | string> | undefined, name: string): string | null {
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] ?? null : value;
  }
  return null;
}

/** Wires the live page rules for every app window. Call once, when the app is ready. */
export function installWebLiveHost(options: { devServerUrl?: string | null }): void {
  const session = webReaderSession();
  session.on("will-download", handleDownload);
  // A live page navigating to a PDF would show Chromium's viewer: open it in Lyceum's reader instead.
  session.webRequest.onHeadersReceived((details, callback) => {
    const guest = details.webContents;
    if (details.resourceType === "mainFrame" && details.method === "GET" && details.statusCode < 300 && isLiveGuest(guest)
      && isPdfContentType(headerValue(details.responseHeaders, "content-type"))) {
      callback({ cancel: true });
      void openPdfFromUrl(guest, details.url);
      return;
    }
    callback({});
  });

  app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() === "webview") {
      configureGuest(contents);
      return;
    }
    contents.on("will-attach-webview", (event, webPreferences, params) => {
      const embedderUrl = contents.getURL();
      const allowed = isTrustedEmbedderUrl(embedderUrl, options.devServerUrl)
        && hardenWebviewAttach(webPreferences as MutableWebPreferences, params as WebviewAttachParams);
      if (!allowed) event.preventDefault();
    });
  });
}

/** Runs a bridge command for the live page `guestId`, if `sender` is the window embedding it. */
export async function runWebLiveCommand(sender: WebContents, guestId: unknown, command: unknown): Promise<boolean> {
  if (typeof guestId !== "number" || !Number.isInteger(guestId)) return false;
  const guest = electron.webContents.fromId(guestId);
  if (!isLiveGuest(guest) || guest.hostWebContents?.id !== sender.id) return false;
  const value = command as Partial<WebLiveCommand> | null;
  let code: string | null = null;
  if (value?.type === "restore" && value.target && typeof value.target === "object") code = buildRestoreScript(value.target);
  else if (value?.type === "clear-selection") code = CLEAR_SELECTION_SCRIPT;
  else if (value?.type === "goto-heading" && typeof value.index === "number") code = buildGotoHeadingScript(value.index, typeof value.label === "string" ? value.label : "");
  if (!code) return false;
  try {
    return Boolean(await guest.executeJavaScriptInIsolatedWorld(LIVE_BRIDGE_WORLD_ID, [{ code }]));
  } catch {
    return false;
  }
}
