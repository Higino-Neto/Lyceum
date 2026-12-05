import electron, { type BrowserWindow as ElectronBrowserWindow, type IpcMain } from "electron";
import { autoUpdater } from "electron-updater";
import type { ProgressInfo, UpdateInfo } from "electron-updater";
import { readFileSync } from "node:fs";
import path from "node:path";
import { desktopUpdateChannel, resolveDesktopRelease, type GithubRelease } from "./desktop-release-resolver";
import { detectLinuxPackageKind, installLinuxPackage, LinuxInstallError } from "./linux-package-installer";
import { detectDistributionChannel, isStoreDistribution, type DistributionChannel } from "./distribution-channel";

const { app } = electron;
const GITHUB_OWNER = "Higino-Neto";
const GITHUB_REPOSITORY = "Lyceum";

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

function disabledReason(): string {
  if (isLegacyBuild()) {
    return "Atualizacoes automaticas estao desativadas no build Legacy para evitar pacotes incompativeis.";
  }
  if (isStoreDistribution(distributionChannel)) {
    return "Atualizacoes deste Lyceum sao feitas pela loja de aplicativos.";
  }
  return "Atualizacoes automaticas ficam disponiveis apenas no aplicativo instalado.";
}

async function configureDesktopReleaseFeed() {
  const response = await fetch(
    `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPOSITORY}/releases?per_page=30`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Lyceum-Desktop/${app.getVersion()}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    },
  );
  if (!response.ok) {
    throw new Error(`GitHub respondeu ${response.status} ao buscar versoes desktop`);
  }
  const releases = await response.json() as GithubRelease[];
  const desktopRelease = resolveDesktopRelease(releases);
  if (!desktopRelease) {
    throw new Error("Nenhuma versao desktop com metadados de atualizacao foi encontrada");
  }
  autoUpdater.channel = desktopUpdateChannel(process.platform, process.arch);
  autoUpdater.setFeedURL({ provider: "generic", url: desktopRelease.feedUrl });
}

export type LyceumUpdateStatus =
  | "idle"
  | "disabled"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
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
  error?: string;
}

let updateWindow: ElectronBrowserWindow | null = null;
/** Path of the downloaded installer (from "update-downloaded"). */
let downloadedFile: string | null = null;
let linuxInstallRunning = false;
let initialized = false;
let state: LyceumUpdateState = {
  status: updatesEnabled() ? "idle" : "disabled",
  currentVersion: app.getVersion(),
  source: distributionChannel,
  canCheck: updatesEnabled(),
  canInstall: false,
  updateAvailable: false,
  error: updatesEnabled() ? undefined : disabledReason(),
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

  if (nextStatus === "authorizing" || nextStatus === "installing" || nextStatus === "installed") {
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

export function setUpdateWindow(window: ElectronBrowserWindow | null) {
  updateWindow = window;
}

export function getUpdateState(): LyceumUpdateState {
  return state;
}

export function initializeUpdateService() {
  if (initialized) return;
  initialized = true;

  if (!updatesEnabled()) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("checking-for-update", () => {
    patchState({
      status: "checking",
      error: undefined,
      progress: undefined,
    });
  });

  autoUpdater.on("update-available", (info) => {
    patchState({
      status: "available",
      updateAvailable: true,
      updateInfo: toReleaseInfo(info),
      error: undefined,
      checkedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on("update-not-available", (info) => {
    patchState({
      status: "not-available",
      updateInfo: toReleaseInfo(info),
      error: undefined,
      checkedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on("download-progress", (progress) => {
    patchState({
      status: "downloading",
      progress: toProgressInfo(progress),
      error: undefined,
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    downloadedFile = info.downloadedFile || null;
    patchState({
      status: "downloaded",
      updateInfo: toReleaseInfo(info),
      progress: { ...(state.progress || { bytesPerSecond: 0, transferred: 0, total: 0 }), percent: 100 },
      error: undefined,
      downloadedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on("error", (error) => {
    patchState({
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

export async function checkForAppUpdates() {
  initializeUpdateService();

  if (!updatesEnabled()) {
    patchState({
      status: "disabled",
      error: disabledReason(),
    });
    return state;
  }

  try {
    patchState({ status: "checking", error: undefined, progress: undefined });
    await configureDesktopReleaseFeed();
    await autoUpdater.checkForUpdates();
  } catch (error) {
    patchState({
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return state;
}

export async function downloadAppUpdate() {
  initializeUpdateService();

  if (!updatesEnabled()) {
    patchState({
      status: "disabled",
      error: disabledReason(),
    });
    return state;
  }

  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    patchState({
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return state;
}

export function installDownloadedUpdate() {
  initializeUpdateService();

  if (!updatesEnabled()) {
    return { success: false, error: disabledReason(), state };
  }

  if (state.status !== "downloaded") {
    return {
      success: false,
      error: "Nenhuma atualizacao baixada para instalar.",
      state,
    };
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

async function installLinuxUpdate(kind: "rpm" | "deb", file: string, version: string) {
  linuxInstallRunning = true;
  patchState({ status: "authorizing", error: undefined });
  try {
    await installLinuxPackage({
      kind,
      file,
      expectedVersion: version,
      onAuthorizing: () => {
        // pkexec returns only after the password and the package manager, so
        // "installing" is shown right away; the prompt sits on top of it.
        setTimeout(() => {
          if (state.status === "authorizing") patchState({ status: "installing" });
        }, 1500);
      },
    });
    patchState({ status: "installed", error: undefined });
    // Already installed: the quit handler must not run the installer again.
    autoUpdater.autoInstallOnAppQuit = false;
    setTimeout(() => {
      app.relaunch();
      app.quit();
    }, 1200);
  } catch (error) {
    const message = error instanceof LinuxInstallError
      ? error.manualCommand && error.code !== "cancelled"
        ? `${error.message} Para instalar manualmente: ${error.manualCommand}`
        : error.message
      : error instanceof Error ? error.message : String(error);
    console.warn("[Updates] Linux package install failed:", error);
    // Back to "downloaded" so the button can be used again.
    patchState({ status: "downloaded", error: message });
  } finally {
    linuxInstallRunning = false;
  }
}

export function registerUpdateHandlers(ipcMain: IpcMain) {
  ipcMain.handle("updates:get-status", () => getUpdateState());
  ipcMain.handle("updates:check", () => checkForAppUpdates());
  ipcMain.handle("updates:download", () => downloadAppUpdate());
  ipcMain.handle("updates:install-now", () => installDownloadedUpdate());
}
