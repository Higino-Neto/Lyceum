/**
 * Where a live web page (the "Página" mode of a web tab) may go. Shared by
 * the main process, which enforces it on the guest page, and the renderer,
 * which uses it before handing URLs to the `<webview>`. Framework independent.
 */

/**
 * Session of every web request made for reader tabs (article fetches, hidden
 * renders, live pages). Persistent so institutional sign-ins survive restarts.
 */
export const WEB_READER_PARTITION = "persist:web-reader";

/** What to do with a navigation or a `window.open` request from a live page. */
export type WebNavigationDecision = "allow" | "external" | "block";

/** Schemes handed to the operating system (mail and phone links) instead of loading them. */
const EXTERNAL_SCHEMES = new Set(["mailto:", "tel:"]);
/** Extra schemes subframes may use (about:blank iframes, generated content). */
const SUBFRAME_SCHEMES = new Set(["about:", "data:", "blob:"]);

function parse(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 8192) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** True for absolute http(s) URLs with a host: the only thing a live page may load at top level. */
export function isLiveWebUrl(raw: unknown): raw is string {
  const url = parse(raw);
  return Boolean(url && (url.protocol === "http:" || url.protocol === "https:") && url.hostname);
}

/** Main-frame navigations and new-window requests. */
export function classifyLiveNavigation(raw: unknown): WebNavigationDecision {
  if (isLiveWebUrl(raw)) return "allow";
  const url = parse(raw);
  if (url && EXTERNAL_SCHEMES.has(url.protocol)) return "external";
  return "block";
}

/** Iframes inside the live page may also use about:, data: and blob: documents. */
export function classifyLiveSubframeNavigation(raw: unknown): WebNavigationDecision {
  const url = parse(raw);
  if (url && SUBFRAME_SCHEMES.has(url.protocol)) return "allow";
  return classifyLiveNavigation(raw) === "allow" ? "allow" : "block";
}

/** Downloads that should open as a PDF tab rather than be refused. */
export function isPdfDownload(mimeType: string | null | undefined, fileName: string | null | undefined, url: string | null | undefined): boolean {
  if (/^application\/(x-)?pdf\b/i.test(mimeType ?? "")) return true;
  if (/\.pdf$/i.test(fileName ?? "")) return true;
  const parsed = parse(url);
  return Boolean(parsed && /\.pdf$/i.test(parsed.pathname));
}
