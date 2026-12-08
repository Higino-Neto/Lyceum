/**
 * One look for text selection in every reader.
 *
 * - App-DOM readers (learning reader, web reading mode, mobile text) use
 *   native `::selection` through `selection.css` + the `lyceum-reading-selection`
 *   class; the colour follows the app theme/accent via `--selection`.
 * - Isolated documents (EPUB section iframes, a future live-page webview)
 *   cannot see the app's CSS variables: inject `buildSelectionCss()`.
 * - The desktop PDF viewer draws its own overlay (resources/pdfjs-viewer,
 *   features/selection) from the host's `selection` token, with the same
 *   radius/fade values as below.
 */
import { getAccentColor } from "../../theme/palettes";
import { resolveThemeTokens } from "../../theme/tokens";

/** Paper the text sits on; sepia is a fixed warm paper in every reader. */
export type SelectionSurface = "light" | "dark" | "sepia";

export const SELECTION_RADIUS_PX = 3;
export const SELECTION_FADE_MS = 120;
/** Warm amber that reads on sepia paper without muddying the brown ink. */
export const SEPIA_SELECTION = "rgb(217 119 6 / 0.26)";
/** Root attribute ("on"/"off") the overlays and CSS read for the fade-in. */
export const SELECTION_MOTION_ATTRIBUTE = "data-lyceum-selection-motion";

/** The accent the app currently applies (set on <html> by the theme layer). */
export function currentAccentColor(root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement): string | undefined {
  return root?.dataset.accentColor || undefined;
}

/** Selection fill for a surface: the accent at 30% (same as the app token), amber on sepia. */
export function resolveSelectionColor(surface: SelectionSurface, accentColor?: string | null): string {
  if (surface === "sepia") return SEPIA_SELECTION;
  return resolveThemeTokens(surface, getAccentColor(accentColor).id).selection;
}

export interface SelectionCssOptions {
  surface: SelectionSurface;
  accentColor?: string | null;
  /** Selector prefix; empty styles the whole document (iframes, webviews). */
  scope?: string;
  /** False when the user turned the selection animation off. */
  motion?: boolean;
  /** Override the document's own ::selection rules (live web pages). */
  important?: boolean;
}

/**
 * CSS for documents that do not inherit the app's stylesheet: native
 * `::selection` colours plus the shared tokens as custom properties (for any
 * overlay drawn inside that document). Safe to inject repeatedly.
 */
export function buildSelectionCss({ surface, accentColor, scope = "", motion = true, important = false }: SelectionCssOptions): string {
  const color = resolveSelectionColor(surface, accentColor);
  const root = scope || ":root";
  const prefix = scope ? `${scope} ` : "";
  return [
    `${root} { --lyceum-selection-bg: ${color}; --lyceum-selection-radius: ${SELECTION_RADIUS_PX}px; --lyceum-selection-fade: ${motion ? SELECTION_FADE_MS : 0}ms; }`,
    important
      ? `${prefix}::selection { background-color: ${color} !important; color: inherit !important; }`
      : `${prefix}::selection { background-color: ${color}; }`,
  ].join("\n");
}

/** Reflects the effective animation preference on a root element. */
export function applySelectionMotion(root: HTMLElement, enabled: boolean): void {
  root.setAttribute(SELECTION_MOTION_ATTRIBUTE, enabled ? "on" : "off");
}
