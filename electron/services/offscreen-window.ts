import type { BrowserWindow } from "electron";

/**
 * Disposes of a hidden helper window (printer, preview, page renderer).
 * `destroy()` kills its renderer while Chromium may hand that same dying
 * process to the next helper window of the same site: the next `loadURL` of
 * a file:// page then fails with ERR_FAILED (and later ones hang). A normal
 * close waits for the renderer to go away; destroy is only the fallback.
 */
export function disposeWindow(window: BrowserWindow, timeoutMs = 5000): Promise<void> {
  if (window.isDestroyed()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!window.isDestroyed()) window.destroy();
      resolve();
    }, timeoutMs);
    window.once("closed", () => {
      clearTimeout(timer);
      resolve();
    });
    window.close();
  });
}
