import type { IpcMain } from "electron";
import {
  buildArticleDocument,
  decodeHtml,
  fileStemFromUrl,
  findCitationPdfUrl,
  findDocumentTitle,
  isHtmlContentType,
  isPdfBytes,
  isPdfContentType,
  resolveFetchTarget,
  safeFileStem,
  WEB_ARTICLE_MAX_CHARS,
  WEB_FETCH_TIMEOUT_MS,
  WEB_HTML_MAX_BYTES,
  WEB_IMAGE_MAX_BYTES,
  WEB_PDF_MAX_BYTES,
  WebReaderError,
  type WebErrorCode,
} from "../services/web-reader";

export interface WebDocumentResult {
  fileHash: string;
  title: string;
  filePath: string;
  fileType: "pdf";
}

export type WebResolveResult =
  | { type: "pdf"; document: WebDocumentResult; url: string }
  | { type: "html"; html: string; url: string; title: string | null }
  | { type: "error"; code: WebErrorCode; status?: number };

export type WebSaveResult =
  | { success: true; duplicate: boolean; fileName?: string }
  | { success: false; error: string };

interface FetchResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}

export interface WebHandlerDependencies {
  fetch(url: string, init: { signal: AbortSignal; headers: Record<string, string>; redirect: "follow" }): Promise<FetchResponse>;
  /** Stores downloaded PDF bytes and opens them like a local file. */
  openPdf(bytes: Uint8Array, fileStem: string): Promise<WebDocumentResult | null>;
  /** Loads a page in a hidden, sandboxed window and returns its rendered DOM. */
  renderPage(url: string): Promise<{ html: string; url: string }>;
  saveToLibrary(fileName: string, bytes: Uint8Array): Promise<WebSaveResult>;
  openExternal(url: string): Promise<void>;
}

const REQUEST_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8",
};

async function readLimited(response: FetchResponse, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new WebReaderError("tooLarge");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new WebReaderError("tooLarge");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function toErrorResult(error: unknown): WebResolveResult {
  if (error instanceof WebReaderError) return { type: "error", code: error.code, status: error.status };
  return { type: "error", code: "network" };
}

/**
 * Opens web links for the reader: papers become PDF tabs (direct links,
 * arXiv, DOI landing pages with `citation_pdf_url`), other pages return
 * their HTML for the renderer to extract with Readability.
 */
export function createWebResolver(dependencies: WebHandlerDependencies) {
  async function download(url: string, preferPdf: boolean) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEB_FETCH_TIMEOUT_MS);
    try {
      const response = await dependencies.fetch(url, { signal: controller.signal, headers: REQUEST_HEADERS, redirect: "follow" });
      if (!response.ok) throw new WebReaderError("http", response.status);
      const contentType = response.headers.get("content-type");
      const pdfLike = preferPdf || isPdfContentType(contentType) || /octet-stream/i.test(contentType ?? "");
      if (!pdfLike && !isHtmlContentType(contentType)) throw new WebReaderError("unsupported");
      const bytes = await readLimited(response, pdfLike ? WEB_PDF_MAX_BYTES : WEB_HTML_MAX_BYTES);
      return { bytes, contentType, finalUrl: response.url || url };
    } catch (error) {
      if (error instanceof WebReaderError) throw error;
      throw new WebReaderError("network");
    } finally {
      clearTimeout(timer);
    }
  }

  async function openPdf(bytes: Uint8Array, stem: string, url: string): Promise<WebResolveResult> {
    const document = await dependencies.openPdf(bytes, safeFileStem(stem, "paper"));
    if (!document) return { type: "error", code: "unsupported" };
    return { type: "pdf", document, url };
  }

  async function resolve(rawUrl: unknown): Promise<WebResolveResult> {
    try {
      const target = resolveFetchTarget(rawUrl);
      const { bytes, contentType, finalUrl } = await download(target.url, target.preferPdf);
      if (isPdfBytes(bytes)) return await openPdf(bytes, fileStemFromUrl(finalUrl), finalUrl);
      if (bytes.byteLength === 0) throw new WebReaderError("empty");

      const html = decodeHtml(bytes, contentType);
      const title = findDocumentTitle(html);
      const pdfUrl = findCitationPdfUrl(html, finalUrl);
      if (pdfUrl) {
        try {
          const paper = await download(pdfUrl, true);
          if (isPdfBytes(paper.bytes)) return await openPdf(paper.bytes, title ?? fileStemFromUrl(paper.finalUrl), paper.finalUrl);
        } catch {
          // Paywalled or broken PDF link: fall back to the landing page.
        }
      }
      return { type: "html", html, url: finalUrl, title };
    } catch (error) {
      return toErrorResult(error);
    }
  }

  async function render(rawUrl: unknown): Promise<WebResolveResult> {
    try {
      const target = resolveFetchTarget(rawUrl);
      const rendered = await dependencies.renderPage(target.url);
      if (!rendered.html) throw new WebReaderError("empty");
      return { type: "html", html: rendered.html.slice(0, WEB_HTML_MAX_BYTES), url: rendered.url || target.url, title: findDocumentTitle(rendered.html) };
    } catch (error) {
      return toErrorResult(error);
    }
  }

  async function saveArticle(raw: unknown): Promise<WebSaveResult> {
    const article = raw as { title?: unknown; byline?: unknown; url?: unknown; contentHtml?: unknown } | null;
    if (!article || typeof article.title !== "string" || typeof article.contentHtml !== "string" || typeof article.url !== "string") {
      return { success: false, error: "INVALID_INPUT" };
    }
    if (article.contentHtml.length > WEB_ARTICLE_MAX_CHARS) return { success: false, error: "FILE_TOO_LARGE" };
    try {
      resolveFetchTarget(article.url);
    } catch {
      return { success: false, error: "INVALID_INPUT" };
    }
    const html = buildArticleDocument({
      title: article.title,
      byline: typeof article.byline === "string" ? article.byline : null,
      url: article.url,
      contentHtml: article.contentHtml,
    });
    return dependencies.saveToLibrary(`${safeFileStem(article.title)}.html`, new TextEncoder().encode(html));
  }

  /**
   * Article images as data URLs: the app's CSP does not load arbitrary
   * remote images, and embedded images keep saved articles self-contained.
   */
  async function fetchImage(rawUrl: unknown): Promise<string | null> {
    if (typeof rawUrl !== "string" || !/^https?:\/\//i.test(rawUrl)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEB_FETCH_TIMEOUT_MS);
    try {
      const response = await dependencies.fetch(rawUrl, { signal: controller.signal, headers: { Accept: "image/*" }, redirect: "follow" });
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!response.ok || !/^image\/[a-z0-9.+-]+$/.test(contentType)) return null;
      const bytes = await readLimited(response, WEB_IMAGE_MAX_BYTES);
      return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function openExternal(rawUrl: unknown): Promise<boolean> {
    try {
      // A link is opened as it is written; only what was typed is made into an address.
      const exact = typeof rawUrl === "string" && /^(https?:\/\/|mailto:)\S+$/i.test(rawUrl);
      await dependencies.openExternal(exact ? new URL(rawUrl).href : resolveFetchTarget(rawUrl).url);
      return true;
    } catch {
      return false;
    }
  }

  return { resolve, render, saveArticle, fetchImage, openExternal };
}

export function registerWebHandlers(ipcMain: IpcMain, dependencies: WebHandlerDependencies): void {
  const resolver = createWebResolver(dependencies);
  ipcMain.handle("web:resolve", (_, url: unknown) => resolver.resolve(url));
  ipcMain.handle("web:render", (_, url: unknown) => resolver.render(url));
  ipcMain.handle("web:save-article", (_, article: unknown) => resolver.saveArticle(article));
  ipcMain.handle("web:fetch-image", (_, url: unknown) => resolver.fetchImage(url));
  ipcMain.handle("web:open-external", (_, url: unknown) => resolver.openExternal(url));
}
