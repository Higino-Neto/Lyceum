import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, ExternalLink, Loader2, RotateCw } from "lucide-react";
import { useTabContext } from "../../../../../contexts/TabContext";
import { WEB_READER_PARTITION } from "../../../../../core/reader/webNavigationPolicy";
import { bookLocation, webLocation } from "../../../../../features/reader-tabs/model/locations";
import type { WebLiveHostEvent } from "../../../../../features/reader-tabs/web/liveHostEvents";
import { loadWebMode, saveWebMode } from "../../../../../features/reader-tabs/web/webMode";
import { getWebTabEntry } from "../../../../../features/reader-tabs/web/webTabStore";
import type { ViewportRect } from "../../../../../features/notes/ui/floatingPosition";
import { useTranslation } from "../../../../../i18n";
import { LiveContextMenu, type LiveContextMenuItem } from "./LiveContextMenu";
import { useLiveContextMenuItems } from "./liveContextMenuItems";
import { LiveLookupCard, type LiveSelection } from "./LiveLookupCard";
import { LiveSelectionBar } from "./LiveSelectionBar";
import { useWebChaptersOpen, useWebTabEntry, type LiveWebviewElement } from "./liveSupport";
import { AnimatePresence, motion } from "motion/react";
import ChapterSidebar from "../../pdf-reader/chapters/ChapterSidebar";
import { useWebChapters } from "../useWebChapters";
import { useLivePage, type ContextMenuRequest } from "./useLivePage";
import { useTabFavicon } from "./useTabFavicon";
import "./liveWebView.css";

interface LiveWebViewProps {
  tabId: string;
  url: string;
  /** The page navigated by itself (the tab follows without a history entry). */
  onNavigated: (url: string, title?: string) => void;
}

type SelectionState = { selection: LiveSelection; rect: ViewportRect; lookup: boolean } | null;

/**
 * "Página" mode of a web tab: the real page in a hardened `<webview>`
 * (see electron/services/web-live-host.ts), with Lyceum's lookup on top.
 */
export default function LiveWebView({ tabId, url, onNavigated }: LiveWebViewProps) {
  const { t } = useTranslation();
  const { openLocation, updateTabTitle, setActiveTab } = useTabContext();
  const webviewRef = useRef<LiveWebviewElement | null>(null);
  const [initialSrc] = useState(url);
  const [selection, setSelection] = useState<SelectionState>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: LiveContextMenuItem[] } | null>(null);
  const setFavicon = useTabFavicon(tabId);
  const buildMenu = useLiveContextMenuItems();
  const guestIdRef = useRef<number | null>(null);

  /** Guest coordinates (CSS px of the page) to app viewport pixels. */
  const toViewport = useCallback((rect: { x: number; y: number; width: number; height: number }, zoom: number): ViewportRect => {
    const box = webviewRef.current?.getBoundingClientRect();
    return {
      left: (box?.left ?? 0) + rect.x * zoom,
      top: (box?.top ?? 0) + rect.y * zoom,
      width: rect.width * zoom,
      height: rect.height * zoom,
    };
  }, []);

  const clearPageSelection = useCallback(() => {
    if (guestIdRef.current !== null) void window.api?.webLiveCommand?.(guestIdRef.current, { type: "clear-selection" });
  }, []);

  const openInNewTab = useCallback((target: string) => {
    // Pages opened from a live page start live too (unless the reader chose otherwise before).
    if (!loadWebMode(target)) saveWebMode(target, "live");
    openLocation(webLocation(target), { disposition: "new", tabId });
  }, [openLocation, tabId]);

  const handleHostEvent = useCallback((event: WebLiveHostEvent) => {
    switch (event.type) {
      case "selection":
        setSelection((current) => ({
          selection: { text: event.text, sentence: event.sentence, context: event.context, lang: event.lang },
          rect: toViewport(event.end ?? event.rect, zoomRef.current),
          lookup: current?.lookup === true && current.selection.text === event.text,
        }));
        break;
      case "pointer-down":
        // A click in the page closes the bar and the lookup card (the host
        // window never sees mouse events that happen inside the webview).
        setSelection(null);
        setMenu(null);
        break;
      case "selection-cleared":
      case "scroll":
        setSelection((current) => (current?.lookup ? current : null));
        break;
      case "open-url":
        openInNewTab(event.url);
        break;
      case "pdf":
        openLocation(bookLocation(event.document.fileHash, event.document.title, "pdf", { filePath: event.document.filePath, source: "local" }), { disposition: "new", tabId });
        toast.success(t("tabs:web.live.pdfOpened"));
        break;
      case "download-blocked":
        toast(t("tabs:web.live.downloadBlocked", { fileName: event.fileName }));
        break;
      case "download-failed":
        toast.error(t("tabs:web.live.downloadFailed"));
        break;
      default:
        break;
    }
    // zoomRef is stable (a ref from useLivePage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openInNewTab, openLocation, t, tabId, toViewport]);

  const handleContextMenu = useCallback((request: ContextMenuRequest) => {
    const box = webviewRef.current?.getBoundingClientRect();
    const view = webviewRef.current;
    const live = getWebTabEntry(tabId)?.live;
    const items = buildMenu(request, {
      lookUp: () => {
        setSelection((current) => (current ? { ...current, lookup: true } : current));
      },
      copy: () => view?.copy(),
      openLink: (link) => openInNewTab(link),
      copyLink: (link) => void navigator.clipboard?.writeText(link).catch(() => undefined),
      back: () => view?.goBack(),
      forward: () => view?.goForward(),
      reload: () => view?.reload(),
      openExternal: () => void window.api?.webOpenExternal(view?.getURL() || url),
      canGoBack: live?.canGoBack ?? false,
      canGoForward: live?.canGoForward ?? false,
    });
    setMenu({ x: (box?.left ?? 0) + request.x, y: (box?.top ?? 0) + request.y, items });
  }, [buildMenu, openInNewTab, tabId, url]);

  const { status, guestId, zoomRef, retry } = useLivePage({
    tabId,
    url,
    webviewRef,
    onNavigated: (next, title) => {
      setSelection(null);
      onNavigated(next, title);
    },
    onTitle: (title) => updateTabTitle(tabId, title),
    onFavicon: setFavicon,
    onHostEvent: handleHostEvent,
    onContextMenu: handleContextMenu,
    onFocus: () => setActiveTab(tabId),
  });
  guestIdRef.current = guestId;

  const live = useWebTabEntry(tabId)?.live ?? null;
  const [chaptersOpen, setChaptersOpen] = useWebChaptersOpen();
  const gotoHeading = useCallback((index: number, label: string) => live?.controls.gotoHeading(index, label), [live]);
  const chapters = useWebChapters(url, live?.outline ?? null, live?.heading ?? -1, gotoHeading);

  const closeLookup = useCallback(() => {
    setSelection(null);
    clearPageSelection();
  }, [clearPageSelection]);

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
    <div className="relative h-full min-w-0 flex-1">
      <webview
        ref={(node) => {
          webviewRef.current = node as unknown as LiveWebviewElement | null;
        }}
        src={initialSrc}
        partition={WEB_READER_PARTITION}
        className="h-full w-full"
        style={{ display: "flex" }}
      />

      {status.kind === "loading" && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden" aria-hidden>
          <div className="h-full w-1/3 animate-[lx-live-progress_1.2s_ease-in-out_infinite] bg-primary" />
        </div>
      )}

      {(status.kind === "failed" || status.kind === "crashed") && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-surface px-6 text-center">
          <AlertTriangle size={22} className="text-foreground-subtle" />
          <div className="space-y-1">
            <p className="text-base text-foreground">{status.kind === "crashed" ? t("tabs:web.live.crashed") : t("tabs:web.live.loadFailed")}</p>
            {status.kind === "failed" && <p className="text-sm text-foreground-subtle">{status.description}</p>}
            <p className="max-w-md truncate text-xs text-foreground-subtle">{url}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={retry} className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-surface-muted">
              <RotateCw size={14} />
              {t("tabs:web.retry")}
            </button>
            <button type="button" onClick={() => void window.api?.webOpenExternal(url)} className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-surface-muted">
              <ExternalLink size={14} />
              {t("tabs:web.openInBrowser")}
            </button>
          </div>
        </div>
      )}

      {status.kind === "loading" && guestId === null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-foreground-subtle">
          <Loader2 size={20} className="animate-spin" aria-label={t("common:status.loading")} />
        </div>
      )}

      {selection && !selection.lookup && (
        <LiveSelectionBar
          rect={selection.rect}
          onLookUp={() => setSelection((current) => (current ? { ...current, lookup: true } : current))}
          onCopy={() => {
            webviewRef.current?.copy();
            closeLookup();
          }}
        />
      )}
      {selection?.lookup && (
        <LiveLookupCard
          key={selection.selection.text}
          selection={selection.selection}
          rect={selection.rect}
          pageUrl={webviewRef.current?.getURL() || url}
          onClose={closeLookup}
        />
      )}
      {menu && <LiveContextMenu x={menu.x} y={menu.y} items={menu.items} onDismiss={() => setMenu(null)} />}
    </div>
    </div>
  );
}
