import { arxivPdfUrl, parseWebLinkInput } from "../../src/core/reader/webLinks";

/**
 * Pure helpers for opening web links in the reader. Kept free of Electron so
 * the HTML inspection and limits can be unit tested.
 */

export const WEB_HTML_MAX_BYTES = 8 * 1024 * 1024;
export const WEB_PDF_MAX_BYTES = 150 * 1024 * 1024;
export const WEB_FETCH_TIMEOUT_MS = 25_000;
export const WEB_ARTICLE_MAX_CHARS = 24 * 1024 * 1024;
export const WEB_IMAGE_MAX_BYTES = 6 * 1024 * 1024;

export type WebErrorCode = "invalidUrl" | "network" | "tooLarge" | "unsupported" | "http" | "empty";

export class WebReaderError extends Error {
  constructor(readonly code: WebErrorCode, readonly status?: number) {
    super(code);
  }
}

/** Where to fetch first: arXiv identifiers go straight to their PDF. */
export function resolveFetchTarget(raw: unknown): { url: string; preferPdf: boolean } {
  if (typeof raw !== "string") throw new WebReaderError("invalidUrl");
  const link = parseWebLinkInput(raw);
  if (!link) throw new WebReaderError("invalidUrl");
  if (link.kind === "arxiv") return { url: arxivPdfUrl(link.id), preferPdf: true };
  return { url: link.url, preferPdf: false };
}

export function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

export function isPdfContentType(contentType: string | null): boolean {
  return /application\/(x-)?pdf/i.test(contentType ?? "");
}

export function isHtmlContentType(contentType: string | null): boolean {
  if (!contentType) return true; // Many servers omit it; sniffing decides later.
  return /text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType);
}

const ENTITY_MAP: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", "#39": "'" };

function decodeEntities(value: string): string {
  return value
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, entity: string) => ENTITY_MAP[entity] ?? _)
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function parseAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag))) {
    const name = match[1];
    if (name) attributes[name.toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

function head(html: string): string {
  const end = html.search(/<\/head>/i);
  return end > 0 ? html.slice(0, end) : html.slice(0, 200_000);
}

function absoluteHttpUrl(value: string | undefined, baseUrl: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim(), baseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The paper PDF a landing page advertises: Highwire `citation_pdf_url`
 * (used by most publishers and repositories for Google Scholar), then
 * `<link rel="alternate" type="application/pdf">`.
 */
export function findCitationPdfUrl(html: string, baseUrl: string): string | null {
  const section = head(html);
  for (const tag of section.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = parseAttributes(tag);
    const name = (attributes.name ?? attributes.property ?? "").toLowerCase();
    if (name === "citation_pdf_url" || name === "eprints.document_url" || name === "bepress_citation_pdf_url") {
      const url = absoluteHttpUrl(attributes.content, baseUrl);
      if (url) return url;
    }
  }
  for (const tag of section.match(/<link\b[^>]*>/gi) ?? []) {
    const attributes = parseAttributes(tag);
    if (/alternate/i.test(attributes.rel ?? "") && /application\/pdf/i.test(attributes.type ?? "")) {
      const url = absoluteHttpUrl(attributes.href, baseUrl);
      if (url) return url;
    }
  }
  return null;
}

/** Best title for a saved paper: citation_title, og:title, then <title>. */
export function findDocumentTitle(html: string): string | null {
  const section = head(html);
  const metas = (section.match(/<meta\b[^>]*>/gi) ?? []).map(parseAttributes);
  for (const key of ["citation_title", "dc.title", "og:title"]) {
    const value = metas.find((attributes) => (attributes.name ?? attributes.property ?? "").toLowerCase() === key)?.content?.trim();
    if (value) return value;
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(section)?.[1];
  return title ? decodeEntities(title.replace(/\s+/g, " ").trim()) || null : null;
}

/** Charset from the Content-Type header or an early <meta charset>. */
export function detectCharset(contentType: string | null, bytes: Uint8Array): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const sniff = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(sniff)?.[1];
  return (fromMeta ?? "utf-8").toLowerCase();
}

export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const charset = detectCharset(contentType, bytes);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** A file name that is safe on every platform, without an extension. */
export function safeFileStem(raw: string, fallback = "article"): string {
  const cleaned = Array.from(raw, (char) => (char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 120);
  return cleaned || fallback;
}

export function fileStemFromUrl(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
    return safeFileStem(last.replace(/\.pdf$/i, ""), "paper");
  } catch {
    return "paper";
  }
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/**
 * Wraps an already-sanitized article body in a standalone HTML document for
 * the library (the library converts HTML for reading like any other import).
 */
export function buildArticleDocument(article: { title: string; byline?: string | null; url: string; contentHtml: string }): string {
  const title = escapeHtml(article.title);
  const byline = article.byline ? `<p class="byline">${escapeHtml(article.byline)}</p>` : "";
  const source = `<p class="source"><a href="${escapeHtml(article.url)}">${escapeHtml(article.url)}</a></p>`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="source-url" content="${escapeHtml(article.url)}">
</head>
<body>
<article>
<h1>${title}</h1>
${byline}
${source}
${article.contentHtml}
</article>
</body>
</html>
`;
}
