/**
 * Optional tint for live pages. Off by default: injected CSS can break sites,
 * so the choice is remembered per site (origin) and only when the reader
 * turns it on. Filters on the root element keep the page's own layout intact.
 */
export type LiveTheme = "none" | "dark" | "sepia";

export const LIVE_THEMES: readonly LiveTheme[] = ["none", "dark", "sepia"];
export const LIVE_THEME_STORAGE_KEY = "lyceum-web-live-theme";
const MAX_SITES = 200;

const MEDIA = "img, video, picture, canvas, iframe, embed, object, svg image, [style*='background-image']";

/**
 * CSS injected into a live page. `selectionCss` (the app's shared selection
 * look, see features/selection) is always applied so selection matches the
 * other readers; the tint only when the reader chose one.
 */
export function liveThemeCss(theme: LiveTheme, selectionCss: string): string {
  if (theme === "dark") {
    return [
      "html { filter: invert(0.92) hue-rotate(180deg) !important; background: #fff !important; }",
      `${MEDIA} { filter: invert(1) hue-rotate(180deg) !important; }`,
      selectionCss,
    ].join("\n");
  }
  if (theme === "sepia") {
    return [
      "html { filter: sepia(0.45) brightness(0.97) contrast(0.95) !important; background: #fff !important; }",
      selectionCss,
    ].join("\n");
  }
  return selectionCss;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function read(storage: Pick<Storage, "getItem"> | null): Record<string, LiveTheme> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(LIVE_THEME_STORAGE_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, LiveTheme] => LIVE_THEMES.includes(entry[1] as LiveTheme)));
  } catch {
    return {};
  }
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadLiveTheme(url: string, storage: Pick<Storage, "getItem"> | null = defaultStorage()): LiveTheme {
  const origin = originOf(url);
  return (origin && read(storage)[origin]) || "none";
}

export function saveLiveTheme(url: string, theme: LiveTheme, storage: Pick<Storage, "getItem" | "setItem"> | null = defaultStorage()): void {
  const origin = originOf(url);
  if (!origin || !storage) return;
  const map = read(storage);
  delete map[origin];
  if (theme !== "none") map[origin] = theme;
  const entries = Object.entries(map);
  try {
    storage.setItem(LIVE_THEME_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_SITES)))));
  } catch {
    // ignore
  }
}
