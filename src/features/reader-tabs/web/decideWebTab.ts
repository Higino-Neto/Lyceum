import { extractArticle, type WebArticle } from "./webArticle";
import { assessInteractivity, chooseInitialWebMode } from "./webMode";

export interface WebPaperDocument {
  fileHash: string;
  title: string;
  filePath: string;
}

type ResolveResult =
  | { type: "pdf"; document: WebPaperDocument; url: string }
  | { type: "html"; html: string; url: string; title: string | null }
  | { type: "error"; code: string; status?: number };

/** The main-process calls a decision needs (`window.api` on desktop). */
export interface WebTabResolver {
  webResolve(url: string): Promise<ResolveResult>;
  webRender(url: string): Promise<ResolveResult>;
}

export type WebTabDecision =
  | { kind: "pdf"; document: WebPaperDocument }
  | { kind: "reader"; article: WebArticle }
  | { kind: "live"; reason: "interactive" | "no-article" | "unreachable" }
  | { kind: "error"; code: string; httpStatus?: number };

/**
 * What a web tab opens as when the reader has not chosen a mode for the URL:
 * a paper's PDF, the reading view for a plain article, otherwise the live
 * page. Without live pages (mobile, tests) it keeps the reading-view-only
 * behaviour: render scripted pages in a hidden window, or report the error.
 */
export async function decideWebTab(url: string, resolver: WebTabResolver, options: { liveAvailable: boolean }): Promise<WebTabDecision> {
  const resolved = await resolver.webResolve(url);
  if (resolved.type === "pdf") return { kind: "pdf", document: resolved.document };

  if (resolved.type === "error") {
    if (!options.liveAvailable || resolved.code === "invalidUrl") return { kind: "error", code: resolved.code, httpStatus: resolved.status };
    // Blocked fetches, sign-in walls and huge pages often work in the real page.
    return { kind: "live", reason: "unreachable" };
  }

  const article = extractArticle(resolved.html, resolved.url);
  if (options.liveAvailable) {
    const { interactive } = assessInteractivity(resolved.html);
    if (chooseInitialWebMode({ hasArticle: Boolean(article), interactive }) === "reader" && article) return { kind: "reader", article };
    return { kind: "live", reason: article ? "interactive" : "no-article" };
  }

  if (article) return { kind: "reader", article };
  const rendered = await resolver.webRender(url);
  const renderedArticle = rendered.type === "html" ? extractArticle(rendered.html, rendered.url) : null;
  return renderedArticle ? { kind: "reader", article: renderedArticle } : { kind: "error", code: "empty" };
}
