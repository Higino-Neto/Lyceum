import electron, { type BrowserWindow } from "electron";

const { dialog } = electron;

/**
 * The library window: the one the OS focuses on a second launch and the one
 * services report progress to. Detached reading windows are not tracked here.
 */
let mainWindow: BrowserWindow | null = null;

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}

export function setMainWindow(window: BrowserWindow | null): void {
  mainWindow = window;
}

/** Sends an event to the main window's renderer, if one is open. */
export function sendToMainWindow(channel: string, ...args: unknown[]): void {
  mainWindow?.webContents.send(channel, ...args);
}

/** Brings the main window to the front (after a browser round-trip, a second launch...). */
export function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

export function showSaveDialogForMainWindow(options: Electron.SaveDialogOptions) {
  return mainWindow ? dialog.showSaveDialog(mainWindow, options) : dialog.showSaveDialog(options);
}

export function showOpenDialogForMainWindow(options: Electron.OpenDialogOptions) {
  return mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options);
}

/**
 * Some Linux sessions have no portal for native file dialogs; treat that as a
 * canceled dialog instead of an IPC failure.
 */
export async function showOpenDialogSafe(options: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
  try {
    return await dialog.showOpenDialog(options);
  } catch (error) {
    console.warn("[DesktopIntegration] File dialog is unavailable; continuing without it.", {
      platform: process.platform,
      desktop: process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION || undefined,
      error: error instanceof Error ? error.message : String(error),
    });
    return { canceled: true, filePaths: [] };
  }
}
