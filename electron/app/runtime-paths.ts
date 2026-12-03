/**
 * Where the app's own code lives (renderer, preload). Functions, not constants:
 * APP_ROOT is set by main.ts after the imported modules are evaluated.
 * Paths for user data (library, thumbnails) are in services/file-service.ts.
 */
import path from "node:path";

/** Vite dev server URL in development; undefined in packaged builds. */
export function devServerUrl(): string | undefined {
  return process.env.VITE_DEV_SERVER_URL;
}

/** Built renderer (index.html). APP_ROOT is set by main.ts before any window opens. */
export function rendererDist(): string {
  return path.join(process.env.APP_ROOT!, "dist");
}

export function preloadEntry(): string {
  return path.join(process.env.APP_ROOT!, "dist-electron", "preload.cjs");
}
