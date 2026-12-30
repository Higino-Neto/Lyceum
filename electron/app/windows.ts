/** Creating app windows: frameless chrome, zoom and reader shortcuts, loading renderer routes. */
import electron, { type BrowserWindow as ElectronBrowserWindow, type BrowserWindowConstructorOptions } from "electron";
import path from "node:path";
import { setUpdateWindow } from "../services/update-service";
import { setMainWindow } from "./main-window";
import { DARK_TOKENS, LIGHT_TOKENS } from "../../src/theme/tokens";
import { devServerUrl, preloadEntry, rendererDist } from "./runtime-paths";
import { logPerf } from "./startup";
import { readingShortcutFor, zoomActionFor } from "./reader-input";

const { BrowserWindow, nativeTheme } = electron;

/**
 * Native window chrome color used before the renderer paints. The preference
 * can be "system", so the main process can only follow the OS here; explicit
 * light/dark preferences are applied by the pre-paint script in index.html.
 */
export function getWindowBackgroundColor(): string {
  return nativeTheme.shouldUseDarkColors
    ? DARK_TOKENS.background
    : LIGHT_TOKENS.background;
}

export function createAppWindow(
  options: BrowserWindowConstructorOptions = {}
) {
  const appWindow = new BrowserWindow({
    icon: process.platform === "win32"
      ? path.join(process.env.VITE_PUBLIC!, "logo.ico")
      : path.join(process.env.APP_ROOT!, "resources", "icons", electron.app.isPackaged ? "icon_512.png" : "icon-dev_512.png"),
    title: "Lyceum",
    width: 1200,
    height: 800,
    frame: false,
    show: false,
    backgroundColor: getWindowBackgroundColor(),
    webPreferences: {
      preload: preloadEntry(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // Live web pages in reader tabs. Every <webview> is hardened in
      // web-live-host.ts (will-attach-webview) before it can load anything.
      webviewTag: true,
    },
    autoHideMenuBar: true,
    ...options,
  });

  // Avoid showing an unpainted window (dark default flashing for light users).
  // If the event never fires (for example a load failure), the window stays
  // hidden so the error can be diagnosed without a blank frame.
  appWindow.once("ready-to-show", () => {
    logPerf("window-shown");
    appWindow.show();
  });

  appWindow.webContents.on("did-finish-load", () => {
    appWindow.webContents.setZoomFactor(1.0);
  });
  appWindow.webContents.on("before-input-event", (event, input) => {
    const zoom = zoomActionFor(input);
    if (zoom?.kind === "zoom") {
      event.preventDefault();
      const contents = appWindow.webContents;
      const current = contents.getZoomFactor();
      const next = zoom.action === "in" ? Math.min(3.0, current + 0.1) : zoom.action === "out" ? Math.max(0.3, current - 0.1) : 1.0;
      contents.setZoomFactor(next);
      contents.send("zoom-factor-changed", contents.getZoomFactor());
      return;
    }

    if (!isReadingRouteUrl(appWindow.webContents.getURL())) {
      return;
    }

    const shortcut = readingShortcutFor(input, appWindow.isFullScreen());
    if (shortcut?.kind !== "shortcut") {
      return;
    }
    event.preventDefault();
    appWindow.webContents.send("reading-shortcut", shortcut.payload);
  });
  appWindow.on("enter-full-screen", () => appWindow.webContents.send("window:fullscreen-changed", true));
  appWindow.on("leave-full-screen", () => appWindow.webContents.send("window:fullscreen-changed", false));
  appWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  appWindow.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });

  return appWindow;
}

// The main reading page and the lean detached reading window.
const READING_ROUTES = ["/reading", "/reader-window"];

function isReadingRouteUrl(currentUrl: string): boolean {
  try {
    const parsedUrl = new URL(currentUrl);
    return READING_ROUTES.some((route) => parsedUrl.pathname === route || parsedUrl.hash.startsWith(`#${route}`));
  } catch {
    return READING_ROUTES.some((route) => currentUrl.includes(route));
  }
}

export function loadRendererRoute(
  targetWindow: ElectronBrowserWindow,
  route = "/",
  params?: Record<string, string | undefined>
) {
  const searchParams = new URLSearchParams();

  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value) {
      searchParams.set(key, value);
    }
  });

  const queryString = searchParams.toString();

  const devUrl = devServerUrl();
  if (devUrl) {
    const url = new URL(devUrl);
    url.pathname = route;
    url.search = queryString;
    targetWindow.loadURL(url.toString());
  } else {
    const hash = queryString ? `${route}?${queryString}` : route;
    targetWindow.loadFile(path.join(rendererDist(), "index.html"), { hash });
  }
}

export function createWindow(route = "/", params?: Record<string, string | undefined>) {
  const mainWindow = createAppWindow();
  setMainWindow(mainWindow);
  setUpdateWindow(mainWindow);
  mainWindow.maximize();
  loadRendererRoute(mainWindow, route, params);
}
