/** lyceum:// links: the password-reset link from the Supabase e-mail opens the app on /reset-password. */
import electron, { type BrowserWindow as ElectronBrowserWindow, type IpcMain } from "electron";
import path from "node:path";
import { focusMainWindow, getMainWindow } from "./main-window";
import { createWindow, loadRendererRoute } from "./windows";

const { app } = electron;
const APP_PROTOCOL = "lyceum";
const PASSWORD_RESET_DEEP_LINK_ROUTE = "/reset-password";
let pendingAuthDeepLink: string | null = null;
let pendingAuthDeepLinkParams: Record<string, string> | null = null;

function appendUrlSearchParams(target: URLSearchParams, source: string) {
  if (!source.includes("=")) return;

  new URLSearchParams(source.replace(/^\?/, "")).forEach((value, key) => {
    target.set(key, value);
  });
}

function parseAuthDeepLink(rawUrl: string) {
  try {
    const parsedUrl = new URL(rawUrl);

    if (parsedUrl.protocol !== `${APP_PROTOCOL}:`) {
      return null;
    }

    const normalizedHost = parsedUrl.hostname.toLowerCase();
    const normalizedPath = parsedUrl.pathname.replace(/^\/+/, "").toLowerCase();
    const isPasswordResetLink =
      (normalizedHost === "auth" && normalizedPath === "reset-password") ||
      normalizedHost === "reset-password" ||
      normalizedPath === "reset-password";

    if (!isPasswordResetLink) {
      return null;
    }

    const params = new URLSearchParams(parsedUrl.search);
    const hash = parsedUrl.hash.replace(/^#/, "");

    if (hash) {
      const hashQuery = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash;
      appendUrlSearchParams(params, hashQuery);
    }

    return {
      route: PASSWORD_RESET_DEEP_LINK_ROUTE,
      params: Object.fromEntries(params.entries()),
    };
  } catch {
    return null;
  }
}

export function isAuthDeepLink(candidate: string) {
  return parseAuthDeepLink(candidate) !== null;
}

export function registerDefaultAppProtocol() {
  try {
    const isDefaultApp = (process as NodeJS.Process & { defaultApp?: boolean }).defaultApp;
    if (isDefaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(APP_PROTOCOL, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
      return;
    }

    app.setAsDefaultProtocolClient(APP_PROTOCOL);
  } catch (error) {
    console.error("[Main] Failed to register app protocol:", error);
  }
}

function sendAuthDeepLinkToRenderer(
  targetWindow: ElectronBrowserWindow,
  deepLink: { route: string; params: Record<string, string> },
) {
  targetWindow.webContents.send("auth:deep-link", deepLink);
}

export function handleAuthDeepLink(rawUrl: string) {
  const deepLink = parseAuthDeepLink(rawUrl);

  if (!deepLink) {
    return false;
  }

  pendingAuthDeepLinkParams = deepLink.params;

  if (!app.isReady()) {
    pendingAuthDeepLink = rawUrl;
    return true;
  }

  const targetWindow = getMainWindow();
  if (!targetWindow) {
    createWindow(deepLink.route, deepLink.params);
    return true;
  }

  focusMainWindow();
  targetWindow.webContents.once("did-finish-load", () => {
    sendAuthDeepLinkToRenderer(targetWindow, deepLink);
  });
  loadRendererRoute(targetWindow, deepLink.route, deepLink.params);
  return true;
}

function consumeAuthDeepLinkParams() {
  const params = pendingAuthDeepLinkParams;
  pendingAuthDeepLinkParams = null;
  return params;
}

/**
 * The password-reset link the app was started with (or that arrived before
 * the app was ready), as the route the first window should load.
 */
export function takeStartupAuthRoute(startupDeepLink: string | undefined) {
  const initialDeepLink = pendingAuthDeepLink ?? startupDeepLink;
  pendingAuthDeepLink = null;
  const route = initialDeepLink ? parseAuthDeepLink(initialDeepLink) : null;
  if (route) pendingAuthDeepLinkParams = route.params;
  return route;
}

export function registerDeepLinkHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("auth:consume-deep-link-params", () => consumeAuthDeepLinkParams());
}
