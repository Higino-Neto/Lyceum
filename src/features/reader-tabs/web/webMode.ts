/**
 * How a web tab shows its page:
 * - `reader` ("Leitura"): the Readability article, calm and sanitized;
 * - `live` ("Página"): the real page in a hardened `<webview>`, scripts and all;
 * - `archive` ("Arquivo"): reserved for a saved snapshot (not implemented yet).
 */
export type WebViewMode = "reader" | "live" | "archive";

/** Modes that can be chosen today. */
export const AVAILABLE_WEB_MODES: readonly WebViewMode[] = ["reader", "live"];

export function isWebViewMode(value: unknown): value is WebViewMode {
  return value === "reader" || value === "live" || value === "archive";
}

export interface InteractivityReport {
  interactive: boolean;
  /** Short codes of what was found (for diagnostics and tests). */
  signals: string[];
}

/** Markers of publishing tools whose books depend on scripts (notebooks, widgets, math). */
const TOOL_MARKERS: Array<{ signal: string; selector: string }> = [
  { signal: "jupyter-book", selector: "meta[name='generator'][content*='Jupyter' i], meta[name='generator'][content*='Sphinx' i] ~ script[src*='thebe' i], .thebe-launch-button, [data-mystnb], .cell_output, .jp-OutputArea, .jupyter-widgets" },
  { signal: "quarto", selector: "meta[name='generator'][content*='quarto' i], script[src*='quarto' i], .quarto-figure, .cell-output-display" },
  { signal: "bookdown", selector: "meta[name='generator'][content*='bookdown' i], .book .book-summary, script[src*='gitbook' i]" },
  { signal: "distill", selector: "d-article, d-front-matter, d-math, distill-header, dt-article, dt-math, script[src*='distill' i]" },
  { signal: "observable", selector: "script[src*='observablehq' i], script[type='module'][src*='runtime' i], .observablehq" },
  { signal: "d2l", selector: "script[src*='d2l' i], .mdl-layout .d2l, [class*='d2l-tab']" },
  { signal: "pyodide", selector: "script[src*='pyodide' i], script[src*='jupyterlite' i], script[src*='thebe' i], py-script, py-repl" },
];

const MATH_RUNTIME = "script[src*='mathjax' i], script[src*='katex' i], script[type^='math/tex' i], script[id*='MathJax' i]";
// Plain media (audio/video files) reads fine without the page; plots, maps and embeds do not.
const WIDGETS = "canvas, svg[class*='plot' i], .plotly, .bk-root, .vega-embed, .leaflet-container, iframe, embed, object";
// Controls that manipulate content. Buttons and checkboxes are left out: every
// site uses them for menus, toggles and "back to top".
const CONTROLS = "input[type='range'], input[type='number'], input[type='text']:not([name*='search' i]):not([placeholder*='search' i]), select, textarea, [contenteditable='true'], [role='slider']";

/** Elements outside the main text (navigation, search box, cookie banners) are not "interactive content". */
function inChrome(element: Element): boolean {
  return Boolean(element.closest("nav, header, footer, aside, [role='search'], [role='navigation'], [role='banner'], [role='contentinfo'], [role='menu'], [class*='cookie' i], [id*='cookie' i], [class*='menu' i], [class*='dropdown' i], [class*='search' i]"));
}

/**
 * Decides whether a page needs its scripts to be read properly: notebook and
 * book generators, math rendered at runtime, widgets, plots, embedded frames
 * or several form controls in the content. Inputs are raw server HTML, so
 * script-built content shows up as markers, not as rendered widgets.
 */
export function assessInteractivity(html: string): InteractivityReport {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const signals: string[] = [];

  for (const marker of TOOL_MARKERS) {
    try {
      if (doc.querySelector(marker.selector)) signals.push(marker.signal);
    } catch {
      // A selector the parser does not support: ignore that marker.
    }
  }
  if (doc.querySelector(MATH_RUNTIME)) signals.push("math-runtime");

  const widgets = Array.from(doc.querySelectorAll(WIDGETS)).filter((element) => !inChrome(element));
  if (widgets.length > 0) signals.push("widgets");
  const controls = Array.from(doc.querySelectorAll(CONTROLS)).filter((element) => !inChrome(element));
  if (controls.length >= 2) signals.push("controls");

  // Single-page apps: an empty root that scripts fill in.
  const bodyText = doc.body?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const scripts = doc.querySelectorAll("script[src], script[type='module']").length;
  if (bodyText.length < 200 && scripts > 0) signals.push("script-rendered");

  return { interactive: signals.length > 0, signals };
}

/**
 * Mode a web tab opens in when the reader never picked one for this URL:
 * the calm article only when there is a substantial one and nothing on the
 * page needs scripts; the live page otherwise (including "not an article").
 */
export function chooseInitialWebMode(input: { hasArticle: boolean; interactive: boolean }): WebViewMode {
  return input.hasArticle && !input.interactive ? "reader" : "live";
}

/* ── Remembered choice per URL ─────────────────────────────────────────── */

export const WEB_MODE_STORAGE_KEY = "lyceum-web-modes";
const MAX_REMEMBERED_MODES = 400;

/** URL key for remembered settings: no fragment (in-page anchors share the page). */
export function webPageKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url;
  }
}

type ModeMap = Record<string, WebViewMode>;

function readModes(storage: Pick<Storage, "getItem"> | null): ModeMap {
  try {
    const raw = storage?.getItem(WEB_MODE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const modes: ModeMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isWebViewMode(value)) modes[key] = value;
    }
    return modes;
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

export function loadWebMode(url: string, storage: Pick<Storage, "getItem"> | null = defaultStorage()): WebViewMode | null {
  const mode = readModes(storage)[webPageKey(url)];
  // A future "archive" choice falls back to automatic until it exists.
  return mode && AVAILABLE_WEB_MODES.includes(mode) ? mode : null;
}

export function saveWebMode(url: string, mode: WebViewMode, storage: Pick<Storage, "getItem" | "setItem"> | null = defaultStorage()): void {
  if (!storage) return;
  const key = webPageKey(url);
  const modes = readModes(storage);
  delete modes[key];
  modes[key] = mode;
  const entries = Object.entries(modes);
  const kept = Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_REMEMBERED_MODES)));
  try {
    storage.setItem(WEB_MODE_STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Storage full or unavailable: the choice lasts for this session only.
  }
}
