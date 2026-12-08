import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTabContext } from "../../../../../contexts/TabContext";
import { bookLocation } from "../../../../../features/reader-tabs/model/locations";
import { decideWebTab } from "../../../../../features/reader-tabs/web/decideWebTab";
import type { WebArticle } from "../../../../../features/reader-tabs/web/webArticle";
import { loadWebMode, saveWebMode, type WebViewMode } from "../../../../../features/reader-tabs/web/webMode";
import { removeWebTabEntry, setWebTabEntry } from "../../../../../features/reader-tabs/web/webTabStore";
import { useTranslation } from "../../../../../i18n";
import type { DocumentTab } from "../../../../../types/DocumentTab";
import useSessionTracker from "../../../hooks/useSessionTracker";
import type { PaneSession } from "../ReaderPane";
import WebArticleView from "../WebArticleView";
import { isLiveWebAvailable } from "./liveSupport";

const LiveWebView = lazy(() => import("./LiveWebView"));

interface ViewState {
  url: string;
  /** null while the automatic choice runs. */
  mode: WebViewMode | null;
  article: WebArticle | null;
}

function initialView(url: string, liveAvailable: boolean): ViewState {
  const remembered = loadWebMode(url);
  return { url, mode: remembered ?? (liveAvailable ? null : "reader"), article: null };
}

function Spinner({ label }: { label: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-surface px-6 text-center text-foreground-subtle">
      <Loader2 size={20} className="animate-spin" />
      <p className="max-w-md truncate text-sm">{label}</p>
    </div>
  );
}

/**
 * A web tab: "Leitura" (the Readability article) or "Página" (the live page),
 * chosen automatically the first time a URL opens and remembered per URL once
 * the reader switches. Room is left for an "Arquivo" (snapshot) mode.
 */
export default function WebTabView({ tab, session }: { tab: DocumentTab; session: PaneSession }) {
  const { t } = useTranslation();
  const { openLocation, followWebNavigation } = useTabContext();
  const liveAvailable = isLiveWebAvailable();
  const url = tab.url ?? "";
  const [view, setView] = useState<ViewState>(() => initialView(url, liveAvailable));
  /** Last URL the live page reported: tab URL changes that match it came from the page itself. */
  const liveUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (view.url === url) return;
    if (liveUrlRef.current === url) {
      setView((current) => ({ ...current, url }));
      return;
    }
    // Sent somewhere else from outside (omnibox, a link in the reading view, tab history).
    setView(initialView(url, liveAvailable));
  }, [liveAvailable, url, view.url]);

  // Automatic choice for a URL the reader never chose a mode for.
  useEffect(() => {
    if (view.mode !== null || !window.api?.webResolve) return;
    const requested = view.url;
    let cancelled = false;
    const settle = (mode: WebViewMode, article: WebArticle | null = null, remember = false) => {
      if (cancelled) return;
      if (remember) saveWebMode(requested, mode);
      setView((current) => (current.url === requested ? { ...current, mode, article } : current));
    };
    decideWebTab(requested, window.api, { liveAvailable }).then((decision) => {
      if (cancelled) return;
      if (decision.kind === "pdf") {
        openLocation(
          bookLocation(decision.document.fileHash, decision.document.title, "pdf", { filePath: decision.document.filePath, source: "local" }),
          { disposition: "current", tabId: tab.id, replace: true },
        );
        return;
      }
      if (decision.kind === "reader") settle("reader", decision.article, true);
      else if (decision.kind === "live") settle("live", null, decision.reason !== "unreachable");
      // Errors (an invalid address) are explained by the reading view.
      else settle("reader");
    }).catch(() => settle(liveAvailable ? "live" : "reader"));
    return () => {
      cancelled = true;
    };
  }, [liveAvailable, openLocation, tab.id, view.mode, view.url]);

  const setMode = useCallback((mode: WebViewMode) => {
    if (mode === "live" && !liveAvailable) return;
    saveWebMode(url, mode);
    setView((current) => ({ ...current, url, mode, article: null }));
  }, [liveAvailable, url]);

  useEffect(() => {
    setWebTabEntry(tab.id, { mode: view.mode, liveAvailable, setMode });
  }, [liveAvailable, setMode, tab.id, view.mode]);
  useEffect(() => () => removeWebTabEntry(tab.id), [tab.id]);

  // Reading sessions: a web page counts as one page, like other single-page sources.
  const reportSession = useCallback((info: { initialPage: number; finalPage: number }) => {
    session.onReadingInfo({ totalWords: 0, initialPage: info.initialPage, finalPage: info.finalPage });
  }, [session]);
  useSessionTracker(session.hasSessionStarted, session.hasSessionFinished, 1, reportSession);

  const handleLiveNavigation = useCallback((next: string, title?: string) => {
    liveUrlRef.current = next;
    if (!loadWebMode(next)) saveWebMode(next, "live");
    followWebNavigation(tab.id, next, title);
  }, [followWebNavigation, tab.id]);

  if (view.mode === null) return <Spinner label={t("tabs:web.loading", { url: view.url })} />;

  if (view.mode === "live" && liveAvailable) {
    return (
      <Suspense fallback={<Spinner label={t("tabs:web.loading", { url: view.url })} />}>
        <LiveWebView tabId={tab.id} url={view.url} onNavigated={handleLiveNavigation} />
      </Suspense>
    );
  }

  return (
    <WebArticleView
      key={view.url}
      tab={tab}
      initialArticle={view.article}
      onShowLive={liveAvailable ? () => setMode("live") : undefined}
    />
  );
}
