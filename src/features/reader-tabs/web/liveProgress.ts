import { webPageKey } from "./webMode";

/**
 * Reading position in a live web page, remembered per URL: the scrolled
 * fraction of the document plus the nearest heading id above the viewport
 * (and how far past it), which survives layout changes better than pixels.
 */
export interface LiveProgress {
  fraction: number;
  anchor: string | null;
  anchorOffset: number;
  /** Start of the first paragraph on screen and how far it was scrolled past. */
  quote?: string | null;
  quoteOffset?: number;
  updatedAt: number;
}

export const LIVE_PROGRESS_STORAGE_KEY = "lyceum-web-live-progress";
export const LIVE_ZOOM_STORAGE_KEY = "lyceum-web-live-zoom";
const MAX_PROGRESS_ENTRIES = 500;
const MAX_ZOOM_ENTRIES = 200;

export const LIVE_ZOOM = { min: 0.5, max: 3, step: 0.1, default: 1 } as const;
const ANCHOR_PATTERN = /^[^\s"'<>`\\]{1,200}$/;

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function clamp(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null;
}

/** Validates one stored entry; null when it is unusable. */
export function normalizeLiveProgress(raw: unknown): LiveProgress | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const fraction = clamp(value.fraction, 0, 1);
  if (fraction === null) return null;
  const anchor = typeof value.anchor === "string" && ANCHOR_PATTERN.test(value.anchor) ? value.anchor : null;
  return {
    fraction,
    anchor,
    anchorOffset: anchor ? clamp(value.anchorOffset, -1e5, 1e5) ?? 0 : 0,
    ...(typeof value.quote === "string" && value.quote.trim() ? { quote: value.quote.slice(0, 160), quoteOffset: clamp(value.quoteOffset, -1e5, 1e5) ?? 0 } : {}),
    updatedAt: clamp(value.updatedAt, 0, Number.MAX_SAFE_INTEGER) ?? 0,
  };
}

function readMap<T>(storage: Pick<Storage, "getItem"> | null, key: string, normalize: (value: unknown) => T | null): Record<string, T> {
  try {
    const raw = storage?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, T> = {};
    for (const [entryKey, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const normalized = normalize(entry);
      if (normalized !== null) result[entryKey] = normalized;
    }
    return result;
  } catch {
    return {};
  }
}

/** Writes `map` keeping only the `limit` most recently written keys (insertion order). */
function writeMap<T>(storage: Store | null, key: string, map: Record<string, T>, limit: number): void {
  if (!storage) return;
  const entries = Object.entries(map);
  try {
    storage.setItem(key, JSON.stringify(Object.fromEntries(entries.slice(Math.max(0, entries.length - limit)))));
  } catch {
    // Storage full or unavailable: keep going without persistence.
  }
}

export function serializeLiveProgress(map: Record<string, LiveProgress>): string {
  return JSON.stringify(map);
}

export function parseLiveProgressMap(raw: string | null): Record<string, LiveProgress> {
  return readMap({ getItem: () => raw }, LIVE_PROGRESS_STORAGE_KEY, normalizeLiveProgress);
}

export function loadLiveProgress(url: string, storage: Pick<Storage, "getItem"> | null = defaultStorage()): LiveProgress | null {
  return readMap(storage, LIVE_PROGRESS_STORAGE_KEY, normalizeLiveProgress)[webPageKey(url)] ?? null;
}

export function saveLiveProgress(url: string, progress: Omit<LiveProgress, "updatedAt">, storage: Store | null = defaultStorage(), now = Date.now()): void {
  const normalized = normalizeLiveProgress({ ...progress, updatedAt: now });
  if (!normalized) return;
  const key = webPageKey(url);
  const map = readMap(storage, LIVE_PROGRESS_STORAGE_KEY, normalizeLiveProgress);
  delete map[key];
  map[key] = normalized;
  writeMap(storage, LIVE_PROGRESS_STORAGE_KEY, map, MAX_PROGRESS_ENTRIES);
}

export function clampLiveZoom(value: unknown): number {
  const zoom = clamp(value, LIVE_ZOOM.min, LIVE_ZOOM.max);
  return zoom === null ? LIVE_ZOOM.default : Math.round(zoom * 100) / 100;
}

const normalizeZoom = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? clampLiveZoom(value) : null);

/** Zoom of a web tab's live page (per tab, like a browser tab). */
export function loadLiveZoom(tabId: string, storage: Pick<Storage, "getItem"> | null = defaultStorage()): number {
  return readMap(storage, LIVE_ZOOM_STORAGE_KEY, normalizeZoom)[tabId] ?? LIVE_ZOOM.default;
}

export function saveLiveZoom(tabId: string, zoom: number, storage: Store | null = defaultStorage()): void {
  const map = readMap(storage, LIVE_ZOOM_STORAGE_KEY, normalizeZoom);
  delete map[tabId];
  const value = clampLiveZoom(zoom);
  if (value !== LIVE_ZOOM.default) map[tabId] = value;
  writeMap(storage, LIVE_ZOOM_STORAGE_KEY, map, MAX_ZOOM_ENTRIES);
}
