/**
 * Electron main process entry: process-wide switches, single-instance and OS
 * events, then startup once the app is ready. Features live in app/ (process
 * wiring), handlers/ (IPC) and services/ (behavior); see docs/architecture.md.
 */
import electron from "electron";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { initDatabase } from "./local-database";
import { registerLinuxRecommendedApp } from "./services/linux-file-associations";
import { checkProcessingWorkers, disposeProcessingWorkers } from "./workers/processingClient";
import { setFileWatcherRefresh, setWindow as setLibraryWindow } from "./handlers/library.handler";
import { setMainTextLanguage } from "./main-text";
import { queueBookPageCounts, scanLibrary as queueLibraryScan } from "./services/library-service";
import { checkForAppUpdates, initializeUpdateService, setUpdateWindow } from "./services/update-service";
import { installContentSecurityPolicy } from "./app/security-policy";
import { installWebLiveHost } from "./services/web-live-host";
import { installProcessErrorLogging } from "./handlers/diagnostics.handler";
import { createAppLogger } from "./services/app-logger";
import type { LearningBackupService } from "./services/language-learning-backup";
import { cleanupStaleOutputPreviews } from "./services/output-preview";
import { cleanupStaleKindleTempDirs } from "./services/kindle-prepare";
import { setupFileWatcher } from "./services/library-watcher";
import { scheduleThumbnailPrune } from "./services/thumbnails";
import { setupUsbDeviceWatcher } from "./services/usb-devices";
import { focusMainWindow, getMainWindow, setMainWindow } from "./app/main-window";
import {
  handleFatalStartupError,
  logPerf,
  logStartupEnvironment,
  runBackgroundStartupStage,
  runStartupStage,
  warnAboutMissingEngines,
} from "./app/startup";
import { developmentProfile } from "./app/development-profile";
import { rendererDist } from "./app/runtime-paths";
import { createWindow, getWindowBackgroundColor } from "./app/windows";
import {
  handleAuthDeepLink,
  isAuthDeepLink,
  registerDefaultAppProtocol,
  takeStartupAuthRoute,
} from "./app/deep-links";
import { findLaunchFileArg, openLaunchFile, sendOpenedDocument } from "./app/launch-files";
import { registerAppProtocols, registerPrivilegedSchemes } from "./app/protocols";
import { registerIpcHandlers } from "./app/register-ipc";
import { registerDataHandlers } from "./app/register-data-handlers";
import { ensureLibraryFolder } from "./services/file-service";
import { runPrintHost } from "./app/print-host";
import { findPrintHostJob } from "../src/lib/lyceum/render/printHostProtocol";

const { app, BrowserWindow, ipcMain, nativeTheme } = electron;

// The command line starts this binary as a headless PDF printer; that mode
// skips the desktop app entirely (no lock, no database, no windows).
const printHostJob = findPrintHostJob(process.argv);
if (printHostJob) runPrintHost(printHostJob);
else startDesktopApp();

function startDesktopApp() {
  // Everything imported above has been evaluated by now: this is the cost of
  // loading the main bundle before Electron can even start the app.
  logPerf("main-evaluated");

  // Chromium only picks the system keyring on GNOME/KDE. On other Linux sessions
  // (Hyprland, Sway, i3...) it falls back to "basic_text" and safeStorage reports
  // encryption as unavailable, even when a Secret Service (gnome-keyring,
  // KeePassXC) is running. Ask for libsecret explicitly; when no Secret Service
  // exists, safeStorage still reports unavailable and secrets stay in memory only.
  if (
    process.platform === "linux" &&
    !app.commandLine.hasSwitch("password-store") &&
    !/kde|plasma/i.test(`${process.env.XDG_CURRENT_DESKTOP || ""} ${process.env.DESKTOP_SESSION || ""}`)
  ) {
    app.commandLine.appendSwitch("password-store", "gnome-libsecret");
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const __filename = fileURLToPath(import.meta.url);
  Object.defineProperty(globalThis, "__filename", {
    value: __filename,
    configurable: true,
  });

  const bundledFromChunksDir = path.basename(__dirname) === "chunks";
  process.env.APP_ROOT = path.resolve(__dirname, bundledFromChunksDir ? "../.." : "..");

  const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
  // NSIS/Windows may not preserve custom command-line arguments when launching
  // the installed executable. The release smoke test sets this environment flag
  // explicitly, while retaining the argument for local manual invocations.
  const isPackagedSmokeTest = process.env.LYCEUM_SMOKE_TEST === "1" || process.argv.includes("--lyceum-smoke-test");

  process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
    ? path.join(process.env.APP_ROOT, "public")
    : rendererDist();

  const profile = developmentProfile({
    packaged: app.isPackaged,
    appData: app.getPath("appData"),
    override: process.env.LYCEUM_DEV_USER_DATA,
    chosen: app.commandLine.hasSwitch("user-data-dir"),
  });
  if (profile) app.setPath("userData", profile);

  if (VITE_DEV_SERVER_URL) {
    app.commandLine.appendSwitch(
      "disk-cache-dir",
      path.join(os.tmpdir(), `lyceum-electron-dev-cache-${process.pid}`),
    );
    app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
    // Dev-only: lets automation (Playwright connectOverCDP) drive the real app.
    // Usage: LYCEUM_REMOTE_DEBUGGING_PORT=9222 npm run dev
    const remoteDebuggingPort = process.env.LYCEUM_REMOTE_DEBUGGING_PORT;
    if (remoteDebuggingPort && /^\d+$/.test(remoteDebuggingPort)) {
      app.commandLine.appendSwitch("remote-debugging-port", remoteDebuggingPort);
    }
  }

  if (isPackagedSmokeTest) {
    // GitHub's Windows runner has no interactive desktop. These must be set
    // before app.whenReady() so Electron can initialize the real main process.
    app.commandLine.appendSwitch("headless");
    app.commandLine.appendSwitch("disable-gpu");
    app.commandLine.appendSwitch("disable-software-rasterizer");
  }

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
      setMainWindow(null);
      setUpdateWindow(null);
    }
  });

  let languageLearningBackups: LearningBackupService | null = null;

  app.on("before-quit", () => {
    languageLearningBackups?.flush();
    disposeProcessingWorkers();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  registerIpcHandlers(ipcMain);

  const gotTheLock = app.requestSingleInstanceLock();

  if (!gotTheLock) {
    app.quit();
  } else {
    app.on("second-instance", async (_, commandLine) => {
      console.log("[Main] second-instance event triggered", { commandLine });

      const authDeepLink = commandLine.find(isAuthDeepLink);
      if (authDeepLink && handleAuthDeepLink(authDeepLink)) {
        console.log("[Main] Handled auth deep link from second instance");
        return;
      }

      focusMainWindow();

      const filePath = findLaunchFileArg(commandLine.slice(1));
      console.log("[Main] File path found from commandLine:", filePath);
      if (!filePath) return;

      const document = await openLaunchFile(filePath);
      if (document) {
        sendOpenedDocument(document);
        console.log("[Main] Sent file-opened event to renderer");
      }
    });
  }

  registerDefaultAppProtocol();

  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleAuthDeepLink(url);
  });

  const startArgs = process.argv.slice(1);
  const startupAuthDeepLink = startArgs.find(isAuthDeepLink);
  const startupFile = findLaunchFileArg(startArgs);

  registerPrivilegedSchemes();

  // File log for errors and warnings (userData/logs/lyceum.log, rotated), so
  // failures on a user's machine leave a trace that "Abrir logs" can show.
  const appLogger = createAppLogger(path.join(app.getPath("userData"), "logs"));
  appLogger.captureConsole();
  installProcessErrorLogging(app, appLogger);

  app.on("child-process-gone", (_, details) => {
    const level = details.reason === "clean-exit" ? "info" : "warn";
    console[level]("[Main] Electron child process exited", {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      serviceName: details.serviceName,
      name: details.name,
    });
  });

  const LAUNCH_FILE_SERVICES_DELAY_MS = 5_000;

  ipcMain.handle("app:set-language", (_, language: unknown) => setMainTextLanguage(String(language)));

  app.whenReady().then(async () => {
    setMainTextLanguage(app.getLocale());
    logPerf("app-ready");
    logStartupEnvironment(__dirname);
    warnAboutMissingEngines();

    void registerLinuxRecommendedApp();
    void cleanupStaleOutputPreviews(app.getPath("temp"));
    scheduleThumbnailPrune();
    setTimeout(queueBookPageCounts, 60_000).unref?.();
    void cleanupStaleKindleTempDirs();

    if (isPackagedSmokeTest) {
      const { runPackagedSmokeTest } = await import("./app/smoke-test");
      await runPackagedSmokeTest();
      return;
    }

    registerAppProtocols();
    installContentSecurityPolicy(
      electron.session.defaultSession,
      Boolean(process.env.VITE_DEV_SERVER_URL),
    );

    installWebLiveHost({ devServerUrl: process.env.VITE_DEV_SERVER_URL ?? null });

    const database = runStartupStage("SQLite initialization", () => initDatabase());
    logPerf("db-ready");
    runStartupStage("library directory initialization", () => ensureLibraryFolder());
    const { categories, learningBackups } = registerDataHandlers(ipcMain, database, appLogger);
    languageLearningBackups = learningBackups;

    // Keep native window backgrounds aligned when the OS theme changes while a
    // window is open. The renderer owns explicit light/dark preferences.
    nativeTheme.on("updated", () => {
      const background = getWindowBackgroundColor();
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          window.setBackgroundColor(background);
        }
      }
    });

    const initialAuthRoute = takeStartupAuthRoute(startupAuthDeepLink);
    // A file from the OS file manager starts opening right away, in parallel
    // with the renderer boot, instead of after the window finishes loading.
    const launchFile = !initialAuthRoute ? startupFile : undefined;
    const launchDocument = launchFile ? openLaunchFile(launchFile) : null;
    // With a book to open, start on the reader: no dashboard to build first.
    if (launchDocument) createWindow("/reading", { launch: "1" });
    else createWindow(initialAuthRoute?.route ?? "/", initialAuthRoute?.params);
    logPerf("window-created");
    const mainWindow = getMainWindow();
    mainWindow?.webContents.once("did-finish-load", () => logPerf("renderer-loaded"));

    initializeUpdateService();
    setLibraryWindow(mainWindow);
    setFileWatcherRefresh(setupFileWatcher);

    const startSecondaryServices = () => setImmediate(() => {
      runBackgroundStartupStage("processing worker health check", async () => {
        await checkProcessingWorkers();
        console.info("[Main] Processing workers are ready.");
      });
      runBackgroundStartupStage("file watcher", () => setupFileWatcher());
      runBackgroundStartupStage("USB watcher", () => setupUsbDeviceWatcher());
      runBackgroundStartupStage("category import", () => categories.importFromFolders());
      runBackgroundStartupStage("update check", () => checkForAppUpdates());
      runBackgroundStartupStage("library scan", () => queueLibraryScan());
    });

    // Library scan, update check, watchers and category import compete with
    // the reader for CPU and disk; when the OS asked to open a book, let the
    // book appear first.
    const scheduleSecondaryServices = launchDocument
      ? () => setTimeout(startSecondaryServices, LAUNCH_FILE_SERVICES_DELAY_MS)
      : startSecondaryServices;
    if (mainWindow?.webContents.isLoading()) mainWindow.webContents.once("did-finish-load", scheduleSecondaryServices);
    else scheduleSecondaryServices();

    if (launchDocument) {
      console.log("[Main] Startup file detected, opening while the window loads...");
      const deliver = () => {
        void launchDocument.then((document) => {
          if (document && getMainWindow() === mainWindow) sendOpenedDocument(document);
        });
      };
      if (mainWindow?.webContents.isLoading()) mainWindow.webContents.once("did-finish-load", deliver);
      else deliver();
    }
  }).catch(handleFatalStartupError);
}
