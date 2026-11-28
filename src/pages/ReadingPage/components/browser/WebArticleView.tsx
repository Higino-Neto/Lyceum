import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { ExternalLink, Globe, Loader2, RotateCw } from "lucide-react";
import { useTabContext } from "../../../../contexts/TabContext";
import { bookLocation, webLocation } from "../../../../features/reader-tabs/model/locations";
import {
  cacheArticle,
  embedArticleImages,
  estimateReadingMinutes,
  extractArticle,
  getCachedArticle,
  type WebArticle,
} from "../../../../features/reader-tabs/web/webArticle";
import { useTranslation } from "../../../../i18n";
import type { TranslationKey } from "../../../../i18n/keys";
import type { DocumentTab } from "../../../../types/DocumentTab";
import "./webArticle.css";

const WEB_ERROR_KEYS = {
  invalidUrl: "tabs:web.errors.invalidUrl",
  network: "tabs:web.errors.network",
  tooLarge: "tabs:web.errors.tooLarge",
  unsupported: "tabs:web.errors.unsupported",
  empty: "tabs:web.errors.empty",
} as const satisfies Record<string, TranslationKey>;

type ViewState =
  | { status: "loading"; message: "page" | "pdf" }
  | { status: "error"; code: string; httpStatus?: number }
  | { status: "ready"; article: WebArticle };

/** Text first: remote images are shown once fetched (CSP blocks direct loads). */
function withoutRemoteImages(html: string): string {
  return html.replace(/<img\b[^>]*\bsrc="https?:[^"]*"[^>]*>/gi, "");
}

async function loadArticle(url: string): Promise<{ article: WebArticle } | { pdf: { fileHash: string; title: string; filePath: string } } | { error: string; httpStatus?: number }> {
  const api = window.api;
  if (!api?.webResolve) return { error: "unsupported" };
  const resolved = await api.webResolve(url);
  if (resolved.type === "pdf") return { pdf: resolved.document };
  if (resolved.type === "error") return { error: resolved.code, httpStatus: resolved.status };

  let article = extractArticle(resolved.html, resolved.url);
  if (!article) {
    // Pages built by scripts: render them in a hidden window and try again.
    const rendered = await api.webRender(url);
    if (rendered.type === "html") article = extractArticle(rendered.html, rendered.url);
  }
  if (!article) return { error: "empty" };
  return { article };
}

/** Reading view of a web tab: a clean article, or a hand-off to the PDF reader. */
export default function WebArticleView({ tab }: { tab: DocumentTab }) {
  const { t, i18n } = useTranslation();
  const { openLocation, updateTabTitle } = useTabContext();
  const url = tab.url ?? "";
  const [state, setState] = useState<ViewState>(() => {
    const cached = getCachedArticle(url);
    return cached ? { status: "ready", article: cached } : { status: "loading", message: "page" };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedArticle(url);
    if (cached) {
      setState({ status: "ready", article: cached });
      return;
    }
    setState({ status: "loading", message: "page" });

    void (async () => {
      const result = await loadArticle(url);
      if (cancelled) return;
      if ("pdf" in result) {
        setState({ status: "loading", message: "pdf" });
        openLocation(
          bookLocation(result.pdf.fileHash, result.pdf.title, "pdf", { filePath: result.pdf.filePath, source: "local" }),
          { disposition: "current", tabId: tab.id, replace: true },
        );
        return;
      }
      if ("error" in result) {
        setState({ status: "error", code: result.error, httpStatus: result.httpStatus });
        return;
      }

      const textFirst = { ...result.article, contentHtml: withoutRemoteImages(result.article.contentHtml) };
      setState({ status: "ready", article: textFirst });
      updateTabTitle(tab.id, result.article.title);

      const embedded = window.api?.webFetchImage
        ? await embedArticleImages(result.article.contentHtml, (imageUrl) => window.api.webFetchImage(imageUrl))
        : textFirst.contentHtml;
      const complete = { ...result.article, contentHtml: embedded };
      cacheArticle(url, complete);
      if (!cancelled) setState({ status: "ready", article: complete });
    })().catch(() => {
      if (!cancelled) setState({ status: "error", code: "network" });
    });

    return () => {
      cancelled = true;
    };
  }, [attempt, openLocation, tab.id, updateTabTitle, url]);

  // Links behave like a browser: same tab, or a new tab with Ctrl/middle click.
  const handleClick = useCallback((event: MouseEvent<HTMLElement>) => {
    const anchor = (event.target as HTMLElement).closest("a");
    const href = anchor?.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    if (href.startsWith("#")) {
      event.currentTarget.querySelector(`[id="${CSS.escape(href.slice(1))}"], [name="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const newTab = event.ctrlKey || event.metaKey || event.button === 1;
    openLocation(webLocation(href), { disposition: newTab ? "new" : "current", tabId: tab.id });
  }, [openLocation, tab.id]);

  if (state.status === "loading") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-surface px-6 text-center text-foreground-subtle">
        <Loader2 size={20} className="animate-spin" />
        <p className="max-w-md truncate text-sm">
          {state.message === "pdf" ? t("tabs:web.downloadingPdf") : t("tabs:web.loading", { url })}
        </p>
      </div>
    );
  }

  if (state.status === "error") {
    const detail = state.code === "http"
      ? t("tabs:web.errors.http", { status: state.httpStatus ?? "?" })
      : t(WEB_ERROR_KEYS[state.code as keyof typeof WEB_ERROR_KEYS] ?? "tabs:web.errors.network");
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-surface px-6 text-center">
        <Globe size={22} className="text-foreground-subtle" />
        <div className="space-y-1">
          <p className="text-base text-foreground">{t("tabs:web.failed")}</p>
          <p className="text-sm text-foreground-subtle">{detail}</p>
          <p className="max-w-md truncate text-xs text-foreground-subtle">{url}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-surface-muted"
          >
            <RotateCw size={14} />
            {t("tabs:web.retry")}
          </button>
          <button
            type="button"
            onClick={() => void window.api?.webOpenExternal(url)}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-surface-muted"
          >
            <ExternalLink size={14} />
            {t("tabs:web.openInBrowser")}
          </button>
        </div>
      </div>
    );
  }

  const { article } = state;
  const host = (() => {
    try {
      return new URL(article.url).hostname.replace(/^www\./, "");
    } catch {
      return article.url;
    }
  })();
  const published = article.publishedTime ? new Date(article.publishedTime) : null;
  const meta = [
    article.siteName || host,
    article.byline,
    published && !Number.isNaN(published.getTime()) ? published.toLocaleDateString(i18n.language) : null,
    t("tabs:web.readingTime", { minutes: estimateReadingMinutes(article.textLength) }),
  ].filter(Boolean).join(" · ");

  return (
    <div className="h-full overflow-y-auto bg-surface" onClick={handleClick} onAuxClick={handleClick}>
      <article className="lx-web-article" lang={article.lang ?? undefined}>
        <header>
          <h1>{article.title}</h1>
          <p>{meta}</p>
        </header>
        {/* Sanitized by DOMPurify in extractArticle (no scripts, styles or handlers). */}
        <div className="lx-web-body" dangerouslySetInnerHTML={{ __html: article.contentHtml }} />
      </article>
    </div>
  );
}
