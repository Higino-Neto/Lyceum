import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { AppWindow, ExternalLink, Globe, Languages, Loader2, RotateCw } from "lucide-react";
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
import { createTextQuote } from "../../../../core/notes";
import { useAppSettings } from "../../../../contexts/AppSettingsContext";
import { highlightFill } from "../../../../features/notes/noteColors";
import type { RevealRequest } from "../../../../features/notes/notebookSession";
import { sourceFromLocation } from "../../../../features/notes/sources";
import { SelectionNoteBar } from "../../../../features/notes/ui/SelectionNoteBar";
import { TranslatePopover } from "../../../../features/language-learning/ui/TranslatePopover";
import { AnimatePresence, motion } from "motion/react";
import type { LiveHeading } from "../../../../features/reader-tabs/web/liveSelectionBridge";
import { loadArticleProgress, saveArticleProgress } from "../../../../features/reader-tabs/web/webChapters";
import ChapterSidebar from "../pdf-reader/chapters/ChapterSidebar";
import { useWebChaptersOpen } from "./live/liveSupport";
import { useWebChapters } from "./useWebChapters";
import { googleTranslateEnabled } from "../../../../features/language-learning/useGoogleTranslation";
import { loadLearningSettings } from "../../../../features/language-learning/settings";
import { READING_SELECTION_CLASS } from "../../../../features/selection";
import { useReaderNotes, type SelectionDraft } from "../../../../features/notes/ui/useReaderNotes";
import { applyNoteMarks, flashNoteMark, rangeOffsets } from "../../../../features/notes/ui/webHighlights";
import type { ViewportRect } from "../../../../features/notes/ui/floatingPosition";
import "./webArticle.css";

/** Text of the last heading before `node` inside `root` (the article section). */
function sectionTitle(root: HTMLElement, node: Node): string | null {
  let title: string | null = null;
  for (const heading of Array.from(root.querySelectorAll("h1, h2, h3"))) {
    if (heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) title = heading.textContent?.trim() || title;
    else break;
  }
  return title;
}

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

interface WebArticleViewProps {
  tab: DocumentTab;
  /** Article already extracted while choosing the tab's mode (skips a second fetch). */
  initialArticle?: WebArticle | null;
  /** Offered when the page has no readable article: switch to the live page. */
  onShowLive?: () => void;
}

/** Reading view of a web tab: a clean article, or a hand-off to the PDF reader. */
export default function WebArticleView({ tab, initialArticle = null, onShowLive }: WebArticleViewProps) {
  const { t, i18n } = useTranslation();
  const { openLocation, updateTabTitle } = useTabContext();
  const url = tab.url ?? "";
  const [state, setState] = useState<ViewState>(() => {
    const cached = getCachedArticle(url);
    return cached ? { status: "ready", article: cached } : { status: "loading", message: "page" };
  });
  const [attempt, setAttempt] = useState(0);
  const { effectiveTheme } = useAppSettings();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const pendingRevealRef = useRef<string | null>(null);
  const [noteSelection, setNoteSelection] = useState<{ draft: SelectionDraft; rect: ViewportRect } | null>(null);
  const [translateRequest, setTranslateRequest] = useState<{ text: string; rect: ViewportRect } | null>(null);
  const noteSource = useMemo(() => sourceFromLocation(tab), [tab]);
  const readerNotes = useReaderNotes(noteSource, (request: RevealRequest) => {
    const body = bodyRef.current;
    if (!body || !flashNoteMark(body, request.anchor.noteId)) pendingRevealRef.current = request.anchor.noteId;
  });
  const articleHtml = state.status === "ready" ? state.article.contentHtml : null;
  const initialArticleRef = useRef(initialArticle);

  // Chapters (the article's headings) and the reading position, like a live page.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headingElements = useRef<HTMLElement[]>([]);
  const [headings, setHeadings] = useState<LiveHeading[] | null>(null);
  const [headingIndex, setHeadingIndex] = useState(-1);
  const [chaptersOpen, setChaptersOpen] = useWebChaptersOpen();
  const restoredUrl = useRef<string | null>(null);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !articleHtml) {
      setHeadings(null);
      return;
    }
    const elements = Array.from(body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"))
      .filter((element) => (element.textContent ?? "").trim());
    headingElements.current = elements;
    setHeadings(elements.map((element) => ({ level: Number(element.tagName.slice(1)) || 2, text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 160) })));
    const scroller = scrollRef.current;
    if (scroller && restoredUrl.current !== url) {
      restoredUrl.current = url;
      const saved = loadArticleProgress(url);
      if (saved !== null) {
        window.requestAnimationFrame(() => {
          scroller.scrollTop = saved * Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        });
      }
    }
  }, [articleHtml, url]);

  const gotoHeading = useCallback((index: number) => {
    headingElements.current[index]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const chapters = useWebChapters(url, headings, headingIndex, gotoHeading);

  const trackScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const top = scroller.getBoundingClientRect().top;
    let current = -1;
    headingElements.current.forEach((element, index) => {
      if (element.getBoundingClientRect().top - top <= 120) current = index;
    });
    setHeadingIndex(current);
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const max = scroller.scrollHeight - scroller.clientHeight;
      saveArticleProgress(url, max > 0 ? scroller.scrollTop / max : 0);
    }, 400);
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedArticle(url);
    if (cached) {
      setState({ status: "ready", article: cached });
      return;
    }
    setState({ status: "loading", message: "page" });

    void (async () => {
      const prefetched = initialArticleRef.current;
      initialArticleRef.current = null;
      const result = prefetched ? { article: prefetched } : await loadArticle(url);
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

  // Paint passages with notes; again whenever notes or the article change.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !articleHtml) return;
    applyNoteMarks(body, readerNotes.notes.flatMap((note) => note.anchors.flatMap((anchor) =>
      anchor.sourceKey === noteSource?.key && anchor.locator.format === "web"
        ? [{ noteId: note.id, quote: anchor.locator, fill: highlightFill(note.color, effectiveTheme) }]
        : [])));
    if (pendingRevealRef.current && flashNoteMark(body, pendingRevealRef.current)) pendingRevealRef.current = null;
  }, [articleHtml, effectiveTheme, noteSource?.key, readerNotes.notes]);

  const handleMouseUp = useCallback(() => {
    window.requestAnimationFrame(() => {
      const body = bodyRef.current;
      const selection = window.getSelection();
      if (!body || !noteSource || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        setNoteSelection(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const offsets = rangeOffsets(body, range);
      const text = selection.toString().replace(/\s+/g, " ").trim();
      if (!offsets || text.length < 2) {
        setNoteSelection(null);
        return;
      }
      const fullText = body.textContent ?? "";
      const box = range.getBoundingClientRect();
      setNoteSelection({
        rect: { left: box.left, top: box.top, width: box.width, height: box.height },
        draft: {
          source: noteSource,
          anchor: {
            sourceKey: noteSource.key,
            locator: { format: "web", ...createTextQuote(fullText, offsets.start, offsets.end) },
            excerpt: text,
            position: fullText.length > 0 ? offsets.start / fullText.length : 0,
            chapter: sectionTitle(body, range.startContainer),
          },
        },
      });
    });
  }, [noteSource]);

  // One-key actions while a selection is offered: H highlight, N note, A attach.
  useEffect(() => {
    if (!noteSelection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement)?.closest?.("input, textarea")) return;
      const key = event.key.toLowerCase();
      if (key === "h") void readerNotes.highlight(noteSelection.draft);
      else if (key === "n") readerNotes.startNote(noteSelection.draft, noteSelection.rect);
      else if (key === "a" && readerNotes.attachTarget) void readerNotes.attachToActive(noteSelection.draft);
      else if (key !== "escape") return;
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      setNoteSelection(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [noteSelection, readerNotes]);

  // Links behave like a browser: same tab, or a new tab with Ctrl/middle click.
  const handleClick = useCallback((event: MouseEvent<HTMLElement>) => {
    const mark = (event.target as HTMLElement).closest<HTMLElement>("mark[data-note-id]");
    if (mark?.dataset.noteId && window.getSelection()?.isCollapsed !== false) {
      const box = mark.getBoundingClientRect();
      readerNotes.activateNote(mark.dataset.noteId, { left: box.left, top: box.top, width: box.width, height: box.height });
      return;
    }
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
  }, [openLocation, readerNotes, tab.id]);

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
          {onShowLive && (
            <button
              type="button"
              onClick={onShowLive}
              className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-surface-muted"
            >
              <AppWindow size={14} />
              {t("tabs:web.live.showPage")}
            </button>
          )}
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
    <div className="flex h-full w-full bg-surface">
      <AnimatePresence initial={false}>
        {chaptersOpen && (
          <motion.div
            key="web-chapters"
            className="h-full flex-shrink-0 overflow-hidden"
            initial={{ opacity: 0, x: -24, width: 0 }}
            animate={{ opacity: 1, x: 0, width: "auto" }}
            exit={{ opacity: 0, x: -18, width: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36, mass: 0.8 }}
          >
            <ChapterSidebar
              tracker={chapters.tracker}
              currentId={chapters.currentId}
              showPages={false}
              emptyLabel={t("tabs:web.chapters.empty")}
              widthKey="lyceum:web-chapters-width"
              onClose={() => setChaptersOpen(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    <div
      ref={scrollRef}
      className={`h-full min-w-0 flex-1 overflow-y-auto bg-surface ${READING_SELECTION_CLASS}`}
      onClick={handleClick}
      onAuxClick={handleClick}
      onMouseUp={handleMouseUp}
      onScroll={() => {
        if (noteSelection) setNoteSelection(null);
        trackScroll();
      }}
    >
      <article className="lx-web-article" lang={article.lang ?? undefined}>
        <header>
          <h1>{article.title}</h1>
          <p>{meta}</p>
        </header>
        {/* Sanitized by DOMPurify in extractArticle (no scripts, styles or handlers). */}
        <div ref={bodyRef} className="lx-web-body" dangerouslySetInnerHTML={{ __html: article.contentHtml }} />
      </article>
      {noteSelection && !readerNotes.popoverOpen && (
        <SelectionNoteBar
          rect={noteSelection.rect}
          onHighlight={(color) => {
            void readerNotes.highlight(noteSelection.draft, color);
            window.getSelection()?.removeAllRanges();
            setNoteSelection(null);
          }}
          onNote={() => {
            readerNotes.startNote(noteSelection.draft, noteSelection.rect);
            setNoteSelection(null);
          }}
          attachTitle={readerNotes.attachTarget?.title}
          onAttach={() => {
            void readerNotes.attachToActive(noteSelection.draft);
            window.getSelection()?.removeAllRanges();
            setNoteSelection(null);
          }}
        >
          {googleTranslateEnabled() && (
            <button
              type="button"
              onClick={() => {
                setTranslateRequest({ text: noteSelection.draft.anchor.excerpt ?? "", rect: noteSelection.rect });
                setNoteSelection(null);
              }}
              title={`${t("learning:google.translate")}`}
              className="flex h-7 items-center gap-1.5 rounded-md px-2 font-medium text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
            >
              <Languages size={14} />
              {t("learning:google.translate")}
            </button>
          )}
        </SelectionNoteBar>
      )}
      {translateRequest && (
        <TranslatePopover
          text={translateRequest.text}
          rect={translateRequest.rect}
          sourceLanguage={article.lang ?? "auto"}
          targetLanguage={loadLearningSettings(i18n.language.split("-")[0] || "en").nativeLanguage}
          onClose={() => setTranslateRequest(null)}
        />
      )}
      {readerNotes.overlay}
    </div>
    </div>
  );
}
