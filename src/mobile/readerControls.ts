import { useSyncExternalStore } from "react";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
export interface ReaderControlSettings { volumeKeys: boolean; keepAwake: boolean; orientation: "auto" | "portrait" | "landscape"; brightness: number; brightnessChosen?: boolean; tapZones: boolean }
export const defaultReaderControls: ReaderControlSettings = { volumeKeys: false, keepAwake: false, orientation: "auto", brightness: -1, tapZones: false };
export const READER_CONTROLS_STORAGE_KEY = "lyceum-reader-controls";
export function loadReaderControls(): ReaderControlSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(READER_CONTROLS_STORAGE_KEY) || "{}");
    // Brightness saved before this flag came from an accidental edge swipe that
    // started at the maximum: it is dropped and the phone's brightness is used.
    return { ...defaultReaderControls, ...stored, brightness: stored.brightnessChosen ? stored.brightness : -1 };
  } catch { return defaultReaderControls; }
}
export function saveReaderControls(controls: ReaderControlSettings) {
  try { localStorage.setItem(READER_CONTROLS_STORAGE_KEY, JSON.stringify(controls)); } catch { /* Settings remain usable. */ }
  live = controls;
  for (const listener of listeners) listener();
}

// One live copy, so the settings sheet and the open reader always agree.
let live: ReaderControlSettings | null = null;
const listeners = new Set<() => void>();
const readLive = () => (live ??= loadReaderControls());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useReaderControls = () => useSyncExternalStore(subscribe, readLive);
export function updateReaderControls(patch: Partial<ReaderControlSettings>) {
  saveReaderControls({ ...readLive(), ...patch });
}
export const ReaderControls = registerPlugin<{
  shareBook(options: { path: string; name: string; mimeType: string }): Promise<void>;
  configure(options: ReaderControlSettings): Promise<void>;
  voices(): Promise<{ voices: { voiceURI: string; name: string; lang: string }[] }>;
  speak(options: { text: string; voice: string; rate: number }): Promise<{ cancelled?: boolean }>;
  stop(): Promise<void>;
  shareText(options: { text: string }): Promise<void>;
  brightness(): Promise<{ value: number }>;
  /** The phone's own brightness changed: the reader stops overriding it. */
  addListener(event: "systemBrightness", listener: () => void): Promise<PluginListenerHandle>;
  addListener(event: "pageTurn", listener: (event: { direction: number }) => void): Promise<PluginListenerHandle>;
}>("ReaderControls");
export const hasNativeReaderControls = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("ReaderControls");
