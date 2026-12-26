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

/** The hidden tab strip and toolbar are on screen now. */
let chromePeek = false;

export function setReaderChromePeek(value: boolean): void {
  if (chromePeek === value) return;
  chromePeek = value;
  listeners.forEach((listener) => listener());
}

export function useReaderChromePeek(): boolean {
  return useSyncExternalStore(subscribe, () => chromePeek, () => false);
}

/** Height of the app's own bar while it lies over the reader: the tabs come under it. */
let appBarOverlay = 0;

export function setAppBarOverlay(height: number): void {
  if (appBarOverlay === height) return;
  appBarOverlay = height;
  listeners.forEach((listener) => listener());
}

export function useAppBarOverlay(): number {
  return useSyncExternalStore(subscribe, () => appBarOverlay, () => 0);
}

/** Height of the tab strip and toolbar while they are shown over the pages. */
let chromeOverlay = 0;

export function setReaderChromeOverlay(height: number): void {
  if (chromeOverlay === height) return;
  chromeOverlay = height;
  listeners.forEach((listener) => listener());
}

export function useReaderChromeOverlay(): number {
  return useSyncExternalStore(subscribe, () => chromeOverlay, () => 0);
}

/** Books whose reader has a bar of its own, with the Caderno in it. */
let readersWithBar: ReadonlySet<string> = new Set();
const mountedBars: string[] = [];

export function registerReaderBar(fileHash: string): () => void {
  const publish = () => {
    readersWithBar = new Set(mountedBars);
    listeners.forEach((listener) => listener());
  };
  mountedBars.push(fileHash);
  publish();
  return () => {
    mountedBars.splice(mountedBars.indexOf(fileHash), 1);
    publish();
  };
}

export function useReadersWithBar(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => readersWithBar, () => readersWithBar);
}
