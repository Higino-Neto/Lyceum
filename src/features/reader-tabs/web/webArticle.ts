import { Readability } from "@mozilla/readability";
import DOMPurify from "dompurify";

/** A web page reduced to its readable article, safe to render in the app. */
export interface WebArticle {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  excerpt: string | null;
  publishedTime: string | null;
  lang: string | null;
  contentHtml: string;
  textLength: number;
}

/** Below this much text a page is treated as "not an article" (try rendering it). */
export const MIN_ARTICLE_CHARS = 280;
const MAX_EMBEDDED_IMAGES = 40;
const IMAGE_CONCURRENCY = 4;

const FORBIDDEN_TAGS = ["style", "script", "form", "input", "button", "select", "textarea", "iframe", "object", "embed", "link", "meta", "base"];

/** Removes anything active from extracted HTML and pins links to http(s). */
export function sanitizeArticleHtml(html: string): string {
  const purifier = DOMPurify();
  purifier.addHook("afterSanitizeAttributes", (node) => {
    if (node instanceof Element && node.tagName === "A") {
      const href = node.getAttribute("href") ?? "";
      if (!/^https?:\/\//i.test(href) && !href.startsWith("#")) node.removeAttribute("href");
    }
    if (node instanceof Element && node.tagName === "IMG") {
      const src = node.getAttribute("src") ?? "";
      if (!/^(https?:|data:image\/)/i.test(src)) node.removeAttribute("src");
      node.removeAttribute("srcset");
      node.setAttribute("loading", "lazy");
    }
  });
  return purifier.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: FORBIDDEN_TAGS,
    FORBID_ATTR: ["style", "class", "id", "srcset", "sizes"],
  });
}

/**
 * Runs Mozilla Readability on fetched HTML. Returns null when the page has
 * no substantial article (search pages, apps, pages rendered by scripts).
 */
export function extractArticle(html: string, url: string): WebArticle | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // Readability resolves relative links and images against baseURI.
  const base = doc.createElement("base");
  base.href = url;
  doc.head.prepend(base);
  const lang = doc.documentElement.getAttribute("lang");

  const parsed = new Readability(doc, { charThreshold: MIN_ARTICLE_CHARS }).parse();
  const textLength = parsed?.textContent?.trim().length ?? 0;
  if (!parsed?.content || textLength < MIN_ARTICLE_CHARS) return null;

  return {
    url,
    title: parsed.title?.trim() || new URL(url).hostname,
    byline: parsed.byline?.trim() || null,
    siteName: parsed.siteName?.trim() || null,
    excerpt: parsed.excerpt?.trim() || null,
    publishedTime: parsed.publishedTime ?? null,
    lang: parsed.lang || lang,
    contentHtml: sanitizeArticleHtml(parsed.content),
    textLength,
  };
}

/** Replaces remote images by data URLs fetched through the main process. */
export async function embedArticleImages(
  contentHtml: string,
  fetchImage: (url: string) => Promise<string | null>,
): Promise<string> {
  const doc = new DOMParser().parseFromString(`<body>${contentHtml}</body>`, "text/html");
  const images = Array.from(doc.querySelectorAll<HTMLImageElement>("img[src^='http']"));
  const embedded = images.slice(0, MAX_EMBEDDED_IMAGES);
  images.slice(MAX_EMBEDDED_IMAGES).forEach((image) => image.remove());

  let cursor = 0;
  const worker = async () => {
    for (let image = embedded[cursor++]; image; image = embedded[cursor++]) {
      const dataUrl = await fetchImage(image.getAttribute("src") ?? "").catch(() => null);
      if (dataUrl) image.setAttribute("src", dataUrl);
      else image.remove();
    }
  };
  await Promise.all(Array.from({ length: Math.min(IMAGE_CONCURRENCY, embedded.length) }, worker));
  return doc.body.innerHTML;
}

export function estimateReadingMinutes(textLength: number): number {
  // ~5.5 characters per word, ~230 words per minute.
  return Math.max(1, Math.round(textLength / 5.5 / 230));
}

/** Small LRU of extracted articles so switching tabs does not refetch. */
const MAX_CACHED_ARTICLES = 12;
const articleCache = new Map<string, WebArticle>();

export function getCachedArticle(url: string): WebArticle | undefined {
  const article = articleCache.get(url);
  if (article) {
    articleCache.delete(url);
    articleCache.set(url, article);
  }
  return article;
}

export function cacheArticle(requestedUrl: string, article: WebArticle): void {
  articleCache.delete(requestedUrl);
  articleCache.set(requestedUrl, article);
  while (articleCache.size > MAX_CACHED_ARTICLES) {
    const oldest = articleCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    articleCache.delete(oldest);
  }
}
