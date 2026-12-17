import { useSyncExternalStore } from "react";

/**
 * Whether the reading workspace is in focus mode. The app shell reads this
 * to hide its TitleBar and Sidebar so only the book remains on screen; the
 * workspace owns the value and resets it when it unmounts.
 */
let immersive = false;
/** The tab strip and toolbar hide at the top edge (auto-hide or fullscreen). */
let chromeAutoHide = false;
const listeners = new Set<() => void>();

export function setReaderImmersive(value: boolean): void {
  if (immersive === value) return;
  immersive = value;
  listeners.forEach((listener) => listener());
}

export function setReaderChromeAutoHide(value: boolean): void {
  if (chromeAutoHide === value) return;
  chromeAutoHide = value;
  listeners.forEach((listener) => listener());
}

export function useReaderChromeAutoHide(): boolean {
  return useSyncExternalStore(subscribe, () => chromeAutoHide, () => false);
}

export function isReaderImmersive(): boolean {
  return immersive;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useReaderImmersive(): boolean {
  return useSyncExternalStore(subscribe, isReaderImmersive, () => false);
}
