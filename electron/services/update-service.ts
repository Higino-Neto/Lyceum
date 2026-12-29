import electron, { type BrowserWindow as ElectronBrowserWindow, type IpcMain } from "electron";
import { downloadInParts, type DownloadProgress } from "./parallel-download";
import { autoUpdater } from "electron-updater";
import type { ProgressInfo, UpdateInfo } from "electron-updater";
import { readFileSync } from "node:fs";
import path from "node:path";
import { classifyCheckError, desktopUpdateChannel, resolveDesktopFeedUrl, type UpdateCheckErrorCode } from "./desktop-release-resolver";
import { detectLinuxPackageKind, installLinuxPackage, LinuxInstallError, type LinuxInstallErrorCode } from "./linux-package-installer";
import { buildFromSource, cancelSourceBuild, checkSourceFolder, SourceUpdateError, type SourceUpdateErrorCode } from "./source-update";
import { detectDistributionChannel, isStoreDistribution, type DistributionChannel } from "./distribution-channel";

const { app, dialog } = electron;

function isLegacyBuild() {
  if (!app.isPackaged) return false;
  try {
    const metadata = JSON.parse(readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"));
    return metadata.lyceumBuildFlavor === "legacy";
  } catch {
    // Older packages did not have a flavor marker and remain on the modern feed.
    return false;
  }
}

const distributionChannel: DistributionChannel = detectDistributionChannel();

function updatesEnabled() {
  // Store builds are updated by the store; self-updating is forbidden there.
  return app.isPackaged && !isLegacyBuild() && !isStoreDistribution(distributionChannel);
}

/** The interface translates these (settings:updates.errors); details only go to the log. */
export type LyceumUpdateErrorCode = UpdateCheckErrorCode | "download-failed" | "legacy" | `source-${SourceUpdateErrorCode}` | `install-${LinuxInstallErrorCode}`;

function disabledReason(): LyceumUpdateErrorCode | undefined {
  return isLegacyBuild() ? "legacy" : undefined;
}

async function configureDesktopReleaseFeed() {
  const url = await resolveDesktopFeedUrl();
  autoUpdater.channel = desktopUpdateChannel(process.platform, process.arch);
  autoUpdater.setFeedURL({ provider: "generic", url });
}

export type LyceumUpdateStatus =
  | "idle"
  | "disabled"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "building"
  | "authorizing"
  | "installing"
  | "installed"
  | "error";

export interface LyceumUpdateReleaseInfo {
  version?: string;
  releaseName?: string;
  releaseDate?: string;
  releaseNotes?: string | null;
}

export interface LyceumUpdateProgress {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

export interface LyceumUpdateState {
  status: LyceumUpdateStatus;
  currentVersion: string;
  source: DistributionChannel;
  canCheck: boolean;
  canInstall: boolean;
  updateAvailable: boolean;
  checkedAt?: string;
  downloadedAt?: string;
  updateInfo?: LyceumUpdateReleaseInfo;
  progress?: LyceumUpdateProgress;
  errorCode?: LyceumUpdateErrorCode;
  /** This copy can be built and installed from a folder with the source code. */
  canBuild: boolean;
  /** Command that installs the downloaded Linux package by hand. */
  manualCommand?: string;
}

let updateWindow: ElectronBrowserWindow | null = null;
/** Path of the downloaded installer (from "update-downloaded"). */
let downloadedFile: string | null = null;
let linuxInstallRunning = false;
let initialized = false;
/** What the build and the package manager wrote, for whoever opens the panel later. */
let log = "";
let state: LyceumUpdateState = {
  status: updatesEnabled() ? "idle" : "disabled",
  currentVersion: app.getVersion(),
  source: distributionChannel,
  canCheck: updatesEnabled(),
  canInstall: false,
  updateAvailable: false,
  canBuild: updatesEnabled() && detectLinuxPackageKind(process.resourcesPath) !== null,
  errorCode: updatesEnabled() ? undefined : disabledReason(),
};

function normalizeReleaseNotes(notes: unknown): string | null {
  if (!notes) return null;
  if (typeof notes === "string") return notes;
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => {
        if (typeof entry === "string") return entry;
        if (entry && typeof entry === "object" && "note" in entry) {
          return String((entry as { note?: unknown }).note ?? "");
        }
        return "";
      })
      .filter(Boolean)
      .join("\n\n");
  }
  return null;
}

function toReleaseInfo(info?: UpdateInfo | null): LyceumUpdateReleaseInfo | undefined {
  if (!info) return undefined;
  return {
    version: info.version,
    releaseName: info.releaseName || undefined,
    releaseDate: info.releaseDate,
    releaseNotes: normalizeReleaseNotes(info.releaseNotes),
  };
}

function toProgressInfo(progress: ProgressInfo): LyceumUpdateProgress {
  return {
    percent: Math.max(0, Math.min(100, progress.percent || 0)),
    bytesPerSecond: progress.bytesPerSecond || 0,
    transferred: progress.transferred || 0,
    total: progress.total || 0,
  };
}

function patchState(patch: Partial<LyceumUpdateState>) {
  const nextStatus = patch.status ?? state.status;
  state = {
    ...state,
    ...patch,
    manualCommand: patch.manualCommand,
    currentVersion: app.getVersion(),
    canCheck: updatesEnabled() && nextStatus !== "checking",
  };

  if (nextStatus === "checking") {
    state.canCheck = false;
  }

  if (nextStatus === "available") {
    state.canInstall = false;
    state.updateAvailable = true;
  }

  if (nextStatus === "downloading") {
    state.canInstall = false;
    state.updateAvailable = true;
  }

  if (nextStatus === "downloaded") {
    state.canInstall = true;
    state.updateAvailable = true;
  }

  if (nextStatus === "building" || nextStatus === "authorizing" || nextStatus === "installing" || nextStatus === "installed") {
    state.canInstall = false;
    state.canCheck = false;
  }

  if (nextStatus === "not-available" || nextStatus === "disabled") {
    state.canInstall = false;
    state.updateAvailable = false;
    state.progress = undefined;
  }

  updateWindow?.webContents.send("updates:status-changed", state);
}

// Colors and cursor moves of the terminal.
// eslint-disable-next-line no-control-regex
const TERMINAL_CODES = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007|\r(?!\n)/g;

function writeLog(text: string) {
  const clean = text.replace(TERMINAL_CODES, "");
  log = (log + clean).slice(-200_000);
  updateWindow?.webContents.send("updates:output", clean);
}

function clearLog() {
  log = "";
  updateWindow?.webContents.send("updates:output", null);
}

function failUpdate(error: unknown, errorCode: LyceumUpdateErrorCode) {
  console.warn(`[Updates] ${errorCode}:`, error);
  patchState({ status: "error", errorCode });
}

export function setUpdateWindow(window: ElectronBrowserWindow | null) {
  updateWindow = window;
}

export function getUpdateState(): LyceumUpdateState {
  return state;
}

interface UpdateDownloadOptions {
  headers?: Record<string, unknown> | null;
  sha512?: string | null;
  cancellationToken: { cancelled: boolean; once?(event: "cancel", handler: () => void): void };
  onProgress?: (progress: DownloadProgress) => void;
}
interface UpdateHttpExecutor { download(url: URL, destination: string, options: UpdateDownloadOptions): Promise<string> }

/** The whole file in parallel parts, instead of the pieces that changed one after the other: many times faster from GitHub. */
function downloadUpdatesInParts() {
  const { httpExecutor } = autoUpdater as unknown as { httpExecutor?: UpdateHttpExecutor };
  if (typeof httpExecutor?.download !== "function") return;
  autoUpdater.disableDifferentialDownload = true;
  const oneConnection = httpExecutor.download.bind(httpExecutor);
  httpExecutor.download = async (url, destination, options) => {
    // The checksum is what tells a good file: without one the updater does as it always did.
    if (!options.sha512) return oneConnection(url, destination, options);
    const stop = new AbortController();
    options.cancellationToken.once?.("cancel", () => stop.abort());
    try {
      const headers = Object.fromEntries(Object.entries(options.headers ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      await downloadInParts(url.href, destination, { headers, sha512: options.sha512, signal: stop.signal, onProgress: options.onProgress });
      return destination;
    } catch (error) {
      if (stop.signal.aborted || options.cancellationToken.cancelled) throw error;
      console.warn("[Updates] Download in parts failed, trying a single connection:", error);
      return oneConnection(url, destination, options);
    }
  };
}

export function initializeUpdateService() {
  if (initialized) return;
  initialized = true;

  if (!updatesEnabled()) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  downloadUpdatesInParts();

  autoUpdater.on("checking-for-update", () => {
    patchState({
      status: "checking",
      errorCode: undefined,
      progress: undefined,
    });
  });

  autoUpdater.on("update-available", (info) => {
    patchState({
      status: "available",
      updateAvailable: true,
      updateInfo: toReleaseInfo(info),
      errorCode: undefined,
      checkedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on("update-not-available", (info) => {
    patchState({
      status: "not-available",
      updateInfo: toReleaseInfo(info),
      errorCode: undefined,
      checkedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on("download-progress", (progress) => {
    patchState({
      status: "downloading",
      progress: toProgressInfo(progress),
      errorCode: undefined,
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    downloadedFile = info.downloadedFile || null;
    patchState({
      status: "downloaded",
      updateInfo: toReleaseInfo(info),
      progress: { ...(state.progress || { bytesPerSecond: 0, transferred: 0, total: 0 }), percent: 100 },
      errorCode: undefined,
      downloadedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on("error", (error) => {
    const downloading = state.status === "available" || state.status === "downloading";
    failUpdate(error, downloading ? "download-failed" : classifyCheckError(error));
  });
}

export async function checkForAppUpdates() {
  initializeUpdateService();

  if (!updatesEnabled()) {
    patchState({
      status: "disabled",
      errorCode: disabledReason(),
    });
    return state;
  }

  try {
    patchState({ status: "checking", errorCode: undefined, progress: undefined });
    await configureDesktopReleaseFeed();
    await autoUpdater.checkForUpdates();
  } catch (error) {
    failUpdate(error, classifyCheckError(error));
  }

  return state;
}

export async function downloadAppUpdate() {
  initializeUpdateService();

  if (!updatesEnabled()) {
    patchState({
      status: "disabled",
      errorCode: disabledReason(),
    });
    return state;
  }

  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    failUpdate(error, "download-failed");
  }

  return state;
}

export function installDownloadedUpdate() {
  initializeUpdateService();

  if (!updatesEnabled()) {
    return { success: false, state };
  }

  if (state.status !== "downloaded") {
    return { success: false, state };
  }

  // deb/rpm: install without blocking the app (see linux-package-installer).
  const linuxKind = detectLinuxPackageKind(process.resourcesPath);
  const expectedVersion = state.updateInfo?.version;
  const installer = downloadedFile ?? (autoUpdater as unknown as { installerPath?: string | null }).installerPath ?? null;
  if (linuxKind && installer && expectedVersion) {
    if (!linuxInstallRunning) void installLinuxUpdate(linuxKind, installer, expectedVersion);
    return { success: true, state };
  }

  setImmediate(() => {
    autoUpdater.quitAndInstall(false, true);
  });

  return { success: true, state };
}

async function installLinuxUpdate(kind: "rpm" | "deb", file: string, version: string, reinstall = false) {
  linuxInstallRunning = true;
  if (!reinstall) clearLog();
  patchState({ status: "authorizing", errorCode: undefined });
  try {
    await installLinuxPackage({
      kind,
      file,
      expectedVersion: version,
      reinstall,
      onOutput: writeLog,
      onAuthorizing: () => {
        // pkexec returns only after the password and the package manager, so
        // "installing" is shown right away; the prompt sits on top of it.
        setTimeout(() => {
          if (state.status === "authorizing") patchState({ status: "installing" });
        }, 1500);
      },
    });
    patchState({ status: "installed", errorCode: undefined });
    // Already installed: the quit handler must not run the installer again.
    autoUpdater.autoInstallOnAppQuit = false;
  } catch (error) {
    console.warn("[Updates] Linux package install failed:", error);
    // Back to the state in which the button can be used again.
    const code = error instanceof LinuxInstallError ? error.code : "failed";
    patchState({
      status: reinstall ? "idle" : "downloaded",
      errorCode: `install-${code}`,
      manualCommand: error instanceof LinuxInstallError && code !== "cancelled" ? error.manualCommand : undefined,
    });
  } finally {
    linuxInstallRunning = false;
  }
}

async function updateFromSource(folder: string) {
  const kind = detectLinuxPackageKind(process.resourcesPath);
  if (!state.canBuild || !kind || linuxInstallRunning) return;
  linuxInstallRunning = true;
  clearLog();
  patchState({ status: "building", errorCode: undefined });
  try {
    const { file, version } = await buildFromSource(folder, kind, writeLog);
    await installLinuxUpdate(kind, file, version, true);
  } catch (error) {
    console.warn("[Updates] Build from source failed:", error);
    const code = error instanceof SourceUpdateError ? error.code : "failed";
    patchState({ status: "idle", errorCode: code === "cancelled" ? undefined : `source-${code}` });
  } finally {
    linuxInstallRunning = false;
  }
}

export function registerUpdateHandlers(ipcMain: IpcMain) {
  ipcMain.handle("updates:get-log", () => log);
  ipcMain.handle("updates:restart", () => {
    if (state.status !== "installed") return;
    app.relaunch();
    app.quit();
  });
  ipcMain.handle("updates:source-pick", async (_event, current?: string) => {
    const options = { properties: ["openDirectory" as const], defaultPath: current || undefined };
    const picked = updateWindow ? await dialog.showOpenDialog(updateWindow, options) : await dialog.showOpenDialog(options);
    return picked.canceled ? null : picked.filePaths[0] ?? null;
  });
  ipcMain.handle("updates:source-check", (_event, folder: string) => checkSourceFolder(folder));
  ipcMain.handle("updates:source-run", (_event, folder: string) => { void updateFromSource(folder); });
  ipcMain.handle("updates:source-cancel", () => cancelSourceBuild());
  ipcMain.handle("updates:get-status", () => getUpdateState());
  ipcMain.handle("updates:check", () => checkForAppUpdates());
  ipcMain.handle("updates:download", () => downloadAppUpdate());
  ipcMain.handle("updates:install-now", () => installDownloadedUpdate());
}
