/**
 * Web links in the reader: papers are kept under userData/web-papers and
 * opened like local files; articles are only written to the library on request.
 */
import electron from "electron";
import path from "node:path";
import crypto from "crypto";
import fs from "fs";
import { disposeWindow } from "./offscreen-window";
import { openReadableFile } from "./library-files";
import { WEB_READER_PARTITION } from "../../src/core/reader/webNavigationPolicy";
import { browserLikeUserAgent, isAllowedLivePermission } from "./web-live-guard";

const { app, BrowserWindow } = electron;

export const WEB_ARTICLE_EXTENSIONS = new Set([".html"]);
const WEB_RENDER_TIMEOUT_MS = 20_000;
const WEB_RENDER_SETTLE_MS = 1_200;

let configuredSession: Electron.Session | null = null;

/**
 * The persistent session shared by article fetches, hidden renders and live
 * pages, so a sign-in done in a live page also unlocks paywalled PDFs.
 * (It replaced the in-memory "web-reader" partition, which kept no data.)
 */
export function webReaderSession(): Electron.Session {
  if (configuredSession) return configuredSession;
  const ses = electron.session.fromPartition(WEB_READER_PARTITION);
  ses.setPermissionRequestHandler((_webContents, permission, callback) => callback(isAllowedLivePermission(permission)));
  ses.setPermissionCheckHandler((_webContents, permission) => isAllowedLivePermission(permission));
  ses.setUserAgent(browserLikeUserAgent(ses.getUserAgent()));
  configuredSession = ses;
  return ses;
}

export async function storeWebPaper(bytes: Uint8Array, fileStem: string) {
  const directory = path.join(app.getPath("userData"), "web-papers");
  await fs.promises.mkdir(directory, { recursive: true });
  const fileHash = crypto.createHash("sha256").update(bytes).digest("hex");
  let destination = path.join(directory, `${fileStem}.pdf`);
  if (fs.existsSync(destination)) {
    const current = crypto.createHash("sha256").update(await fs.promises.readFile(destination)).digest("hex");
    if (current !== fileHash) destination = path.join(directory, `${fileStem} (${fileHash.slice(0, 8)}).pdf`);
  }
  if (!fs.existsSync(destination)) await fs.promises.writeFile(destination, bytes);
  const document = await openReadableFile(destination);
  if (!document) return null;
  return { fileHash: document.fileHash, title: document.title, filePath: destination, fileType: "pdf" as const };
}

export async function renderWebPage(url: string): Promise<{ html: string; url: string }> {
  const renderer = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: WEB_READER_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      webSecurity: true,
    },
  });
  renderer.webContents.setAudioMuted(true);
  renderer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const blockDownloads = (event: Electron.Event, _item: Electron.DownloadItem, contents: Electron.WebContents) => {
    if (contents === renderer.webContents) event.preventDefault();
  };
  webReaderSession().on("will-download", blockDownloads);
  try {
    await Promise.race([
      renderer.loadURL(url),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), WEB_RENDER_TIMEOUT_MS)),
    ]);
    await new Promise((resolve) => setTimeout(resolve, WEB_RENDER_SETTLE_MS));
    const html = await renderer.webContents.executeJavaScript("document.documentElement.outerHTML", true) as string;
    return { html, url: renderer.webContents.getURL() || url };
  } finally {
    webReaderSession().off("will-download", blockDownloads);
    await disposeWindow(renderer);
  }
}
