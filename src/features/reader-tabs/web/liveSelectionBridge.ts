/**
 * The bridge between a live web page (`<webview>` guest) and Lyceum.
 *
 * The main process injects `buildLiveBridgeScript(nonce)` into an isolated
 * world of the page (`executeJavaScriptInIsolatedWorld`): it shares the DOM
 * with the page but none of its JavaScript globals, so the page can neither
 * call nor tamper with it. The script only *reports* (selection, scroll
 * position) by writing one prefixed console line; the main process reads it
 * through `console-message`, validates it with `parseLiveBridgeMessage` and
 * forwards it to the embedding app window. The prefix carries a random nonce
 * the page cannot read (it lives in the isolated world), so the page cannot
 * forge messages. Nothing here gives the page access to `window.api` or IPC.
 *
 * Self-contained on purpose: selection visuals are being unified across
 * readers elsewhere, so the only selection styling for live pages is
 * `LIVE_SELECTION_CSS` below.
 */

/** Isolated world used for the bridge (0 is the page, 999 Electron's preload world). */
export const LIVE_BRIDGE_WORLD_ID = 1042;
export const LIVE_BRIDGE_PREFIX = "__lyceum_live__:";

export const LIVE_LIMITS = {
  text: 400,
  sentence: 800,
  context: 2000,
  lang: 35,
  anchor: 200,
  message: 8000,
} as const;

/**
 * `::selection` styling for live pages, applied together with the optional
 * Lyceum page theme (never on untouched pages). Kept in one constant so it
 * can follow the shared selection style once that lands.
 */
export const LIVE_SELECTION_CSS = `::selection { background: rgba(217, 164, 65, 0.35) !important; color: inherit !important; }`;

export interface LiveRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LiveBridgeMessage =
  | { type: "selection"; text: string; sentence: string; context: string; lang: string | null; rect: LiveRect }
  | { type: "selection-cleared" }
  | { type: "scroll"; fraction: number; anchor: string | null; anchorOffset: number };

export function createBridgeNonce(randomBytes: Uint8Array): string {
  return Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // Control characters never belong in page text we display or look up.
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return clean.length > max ? clean.slice(0, max) : clean;
}

const LANG_PATTERN = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/;
const ANCHOR_PATTERN = /^[^\s"'<>`\\]{1,200}$/;

export function normalizeLang(value: unknown): string | null {
  return typeof value === "string" && value.length <= LIVE_LIMITS.lang && LANG_PATTERN.test(value) ? value : null;
}

/**
 * Validates one console line from the guest page. Returns null for anything
 * that is not a well-formed bridge message carrying `nonce`.
 */
export function parseLiveBridgeMessage(line: unknown, nonce: string): LiveBridgeMessage | null {
  if (typeof line !== "string" || !nonce || line.length > LIVE_LIMITS.message) return null;
  const prefix = `${LIVE_BRIDGE_PREFIX}${nonce}:`;
  if (!line.startsWith(prefix)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line.slice(prefix.length));
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;

  if (raw.t === "sel") {
    const selected = text(raw.text, LIVE_LIMITS.text)?.replace(/\s+/g, " ").trim();
    if (!selected) return null;
    const rect = isRecord(raw.rect) ? raw.rect : null;
    const x = finite(rect?.x, -1e5, 1e5);
    const y = finite(rect?.y, -1e5, 1e5);
    const width = finite(rect?.w, 0, 1e5);
    const height = finite(rect?.h, 0, 1e5);
    if (x === null || y === null || width === null || height === null) return null;
    return {
      type: "selection",
      text: selected,
      sentence: text(raw.sentence, LIVE_LIMITS.sentence)?.replace(/\s+/g, " ").trim() || selected,
      context: text(raw.context, LIVE_LIMITS.context)?.replace(/\s+/g, " ").trim() ?? "",
      lang: normalizeLang(raw.lang),
      rect: { x, y, width, height },
    };
  }
  if (raw.t === "clear") return { type: "selection-cleared" };
  if (raw.t === "scroll") {
    const fraction = finite(raw.fraction, 0, 1);
    if (fraction === null) return null;
    const anchor = typeof raw.anchor === "string" && ANCHOR_PATTERN.test(raw.anchor) ? raw.anchor : null;
    return { type: "scroll", fraction, anchor, anchorOffset: anchor ? finite(raw.offset, -1e5, 1e5) ?? 0 : 0 };
  }
  return null;
}

/**
 * Source of the isolated-world script. Plain ES2017 in a string so bundling
 * never rewrites it; `nonce` is embedded with JSON.stringify.
 */
export function buildLiveBridgeScript(nonce: string): string {
  return `(() => {
  if (globalThis.__lyceumLive) return true;
  const PREFIX = ${JSON.stringify(LIVE_BRIDGE_PREFIX)} + ${JSON.stringify(nonce)} + ":";
  const LIMITS = ${JSON.stringify(LIVE_LIMITS)};
  const log = console.debug.bind(console);
  const send = (message) => { try { log(PREFIX + JSON.stringify(message)); } catch (_) {} };
  const clip = (value, max) => (value.length > max ? value.slice(0, max) : value);
  const BOUNDARY = /[.!?\\u2026\\u3002\\uff01\\uff1f\\n]/;

  const blockOf = (node) => {
    let element = node && (node.nodeType === 1 ? node : node.parentElement);
    while (element && element !== document.body) {
      const display = getComputedStyle(element).display;
      if (!display.startsWith("inline") && display !== "contents") return element;
      element = element.parentElement;
    }
    return element || document.body;
  };
  const langOf = (node) => {
    const element = node && (node.nodeType === 1 ? node : node.parentElement);
    const holder = element && element.closest("[lang]");
    return (holder && holder.getAttribute("lang")) || document.documentElement.getAttribute("lang") || "";
  };

  let reported = false;
  const reportSelection = () => {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      if (reported) { reported = false; send({ t: "clear" }); }
      return;
    }
    const range = selection.getRangeAt(0);
    const selected = range.toString().replace(/\\s+/g, " ").trim();
    if (!selected || selected.length > LIMITS.text) return;
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
    const block = blockOf(range.commonAncestorContainer);
    const full = block.textContent || "";
    let start = 0;
    try {
      const before = document.createRange();
      before.selectNodeContents(block);
      before.setEnd(range.startContainer, range.startOffset);
      start = before.toString().length;
    } catch (_) {}
    const end = Math.min(full.length, start + range.toString().length);
    let from = start;
    while (from > 0 && start - from < LIMITS.sentence && !BOUNDARY.test(full[from - 1])) from -= 1;
    let to = end;
    while (to < full.length && to - end < LIMITS.sentence && !BOUNDARY.test(full[to])) to += 1;
    if (to < full.length) to += 1;
    const contextFrom = Math.max(0, start - LIMITS.context / 2);
    const box = range.getBoundingClientRect();
    reported = true;
    send({
      t: "sel",
      text: selected,
      sentence: clip(full.slice(from, to), LIMITS.sentence),
      context: clip(full.slice(contextFrom, contextFrom + LIMITS.context), LIMITS.context),
      lang: clip(langOf(range.startContainer), LIMITS.lang),
      rect: { x: box.left, y: box.top, w: box.width, h: box.height },
    });
  };
  let selectionTimer = 0;
  const scheduleSelection = () => { clearTimeout(selectionTimer); selectionTimer = setTimeout(reportSelection, 30); };
  document.addEventListener("mouseup", scheduleSelection, true);
  document.addEventListener("keyup", (event) => { if (event.shiftKey || event.key === "Shift") scheduleSelection(); }, true);
  document.addEventListener("selectionchange", () => {
    const selection = document.getSelection();
    if (reported && (!selection || selection.isCollapsed)) scheduleSelection();
  });

  const scroller = () => document.scrollingElement || document.documentElement;
  const fraction = () => {
    const element = scroller();
    const max = element.scrollHeight - element.clientHeight;
    return max > 0 ? Math.min(1, Math.max(0, element.scrollTop / max)) : 0;
  };
  const anchorTargets = () => Array.from(document.querySelectorAll("h1[id], h2[id], h3[id], h4[id], section[id], [id].section"));
  const nearestAnchor = () => {
    let best = null;
    for (const element of anchorTargets()) {
      const top = element.getBoundingClientRect().top;
      if (top <= 80) best = { id: element.id, offset: Math.round(-top) };
      else break;
    }
    return best && best.id.length <= LIMITS.anchor ? best : null;
  };
  let userScrolled = false;
  ["wheel", "keydown", "touchstart", "mousedown"].forEach((name) => window.addEventListener(name, () => { userScrolled = true; }, { capture: true, passive: true }));
  let scrollTimer = 0;
  let lastTop = scroller().scrollTop;
  const reportScroll = () => {
    const top = scroller().scrollTop;
    if (Math.abs(top - lastTop) < 2) return;
    lastTop = top;
    const anchor = nearestAnchor();
    send({ t: "scroll", fraction: fraction(), anchor: anchor ? anchor.id : null, offset: anchor ? anchor.offset : 0 });
  };
  window.addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(reportScroll, 400);
  }, { capture: true, passive: true });
  // Scroll events only fire with rendered frames; a slow poll catches the rest.
  setInterval(reportScroll, 2000);
  window.addEventListener("pagehide", reportScroll);

  const applyPosition = (target) => {
    if (target.anchor) {
      const element = document.getElementById(target.anchor);
      if (element) {
        element.scrollIntoView({ block: "start" });
        scroller().scrollTop += target.anchorOffset || 0;
        return;
      }
    }
    const element = scroller();
    element.scrollTop = target.fraction * Math.max(0, element.scrollHeight - element.clientHeight);
  };

  globalThis.__lyceumLive = {
    restore(target) {
      userScrolled = false;
      // Math typesetting and late widgets change heights: retry until the reader scrolls.
      [0, 400, 1200, 2500].forEach((delay) => setTimeout(() => { if (!userScrolled) applyPosition(target); }, delay));
      return true;
    },
    clearSelection() {
      const selection = document.getSelection();
      if (selection) selection.removeAllRanges();
      reported = false;
      return true;
    },
  };
  return true;
})();`;
}

export interface LiveScrollTarget {
  fraction: number;
  anchor: string | null;
  anchorOffset: number;
}

/** Commands the app may run in the isolated world (data is JSON-embedded, never concatenated). */
export function buildRestoreScript(target: LiveScrollTarget): string {
  const safe: LiveScrollTarget = {
    fraction: finite(target.fraction, 0, 1) ?? 0,
    anchor: typeof target.anchor === "string" && ANCHOR_PATTERN.test(target.anchor) ? target.anchor : null,
    anchorOffset: finite(target.anchorOffset, -1e5, 1e5) ?? 0,
  };
  return `globalThis.__lyceumLive ? globalThis.__lyceumLive.restore(${JSON.stringify(safe)}) : false`;
}

export const CLEAR_SELECTION_SCRIPT = "globalThis.__lyceumLive ? globalThis.__lyceumLive.clearSelection() : false";
