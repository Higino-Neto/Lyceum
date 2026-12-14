import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isLiveWebUrl } from "../../../../../core/reader/webNavigationPolicy";
import type { WebLiveHostEvent } from "../../../../../features/reader-tabs/web/liveHostEvents";
import {
  clampLiveZoom,
  LIVE_ZOOM,
  loadLiveProgress,
  loadLiveZoom,
  saveLiveProgress,
  saveLiveZoom,
} from "../../../../../features/reader-tabs/web/liveProgress";
import { buildSelectionCss, currentAccentColor } from "../../../../../features/selection";
import { liveThemeCss, loadLiveTheme, saveLiveTheme, type LiveTheme } from "../../../../../features/reader-tabs/web/liveTheme";
import { updateLivePage } from "../../../../../features/reader-tabs/web/webTabStore";
import type { LiveWebviewElement } from "./liveSupport";

export type LivePageStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "failed"; description: string }
  | { kind: "crashed" };

export interface ContextMenuRequest {
  x: number;
  y: number;
  linkURL: string;
  selectionText: string;
}

interface UseLivePageOptions {
  tabId: string;
  url: string;
  webviewRef: RefObject<LiveWebviewElement | null>;
  /** The page went somewhere else by itself (link, form, history). */
  onNavigated: (url: string, title?: string) => void;
  onTitle: (title: string) => void;
  onFavicon: (url: string) => void;
  onHostEvent: (event: WebLiveHostEvent) => void;
  onContextMenu: (request: ContextMenuRequest) => void;
  onFocus: () => void;
}

interface WebviewEvent extends Event {
  url?: string;
  isMainFrame?: boolean;
  title?: string;
  favicons?: string[];
  errorCode?: number;
  errorDescription?: string;
  params?: { x: number; y: number; linkURL?: string; selectionText?: string };
}

const ABORTED = -3;
/** The main process cancelled the load on purpose (a PDF, opened as a PDF tab instead). */
const BLOCKED_BY_CLIENT = -20;

/**
 * Drives one `<webview>`: navigation state for the toolbar, title/favicon,
 * per-tab zoom, the optional page theme, reading position (saved while
 * scrolling, restored on load) and the bridge events from the main process.
 */
export function useLivePage(options: UseLivePageOptions) {
  const { tabId, url, webviewRef } = options;
  const [status, setStatus] = useState<LivePageStatus>({ kind: "loading" });
  const [guestId, setGuestId] = useState<number | null>(null);
  const guestIdRef = useRef<number | null>(null);
  guestIdRef.current = guestId;
  const zoomRef = useRef(loadLiveZoom(tabId));
  const themeRef = useRef<LiveTheme>(loadLiveTheme(url));
  const cssKeyRef = useRef<string | null>(null);
  const currentUrlRef = useRef(url);
  const restoredRef = useRef<string | null>(null);
  const callbacks = useRef(options);
  callbacks.current = options;

  const publish = useCallback((patch: Parameters<typeof updateLivePage>[1]) => updateLivePage(tabId, patch), [tabId]);

  const applyTheme = useCallback(async () => {
    const view = webviewRef.current;
    if (!view) return;
    if (cssKeyRef.current) {
      const key = cssKeyRef.current;
      cssKeyRef.current = null;
      await view.removeInsertedCSS(key).catch(() => undefined);
    }
    const theme = themeRef.current;
    const selectionCss = buildSelectionCss({ surface: theme === "sepia" ? "sepia" : "light", accentColor: currentAccentColor(), important: true });
    const css = liveThemeCss(theme, selectionCss);
    cssKeyRef.current = await view.insertCSS(css).catch(() => null);
  }, [webviewRef]);

  const syncHistory = useCallback(() => {
    const view = webviewRef.current;
    if (!view) return;
    try {
      publish({ canGoBack: view.canGoBack(), canGoForward: view.canGoForward() });
    } catch {
      // Not attached yet.
    }
  }, [publish, webviewRef]);

  // Toolbar controls.
  useEffect(() => {
    const view = () => webviewRef.current;
    publish({
      zoom: zoomRef.current,
      theme: themeRef.current,
      controls: {
        goBack: () => view()?.goBack(),
        goForward: () => view()?.goForward(),
        reload: () => view()?.reload(),
        stop: () => view()?.stop(),
        setZoom: (zoom) => {
          const value = clampLiveZoom(zoom);
          zoomRef.current = value;
          saveLiveZoom(tabId, value);
          try {
            view()?.setZoomFactor(value);
          } catch {
            // Applied on the next dom-ready.
          }
          publish({ zoom: value });
        },
        gotoHeading: (index, label) => {
          const id = guestIdRef.current;
          if (id !== null) void window.api?.webLiveCommand?.(id, { type: "goto-heading", index, label });
        },
        setTheme: (theme) => {
          themeRef.current = theme;
          saveLiveTheme(currentUrlRef.current, theme);
          void applyTheme();
          publish({ theme });
        },
      },
    });
    return () => publish(null);
  }, [applyTheme, publish, tabId, webviewRef]);

  // Webview events.
  useEffect(() => {
    const view = webviewRef.current;
    if (!view) return;
    const on = (name: string, handler: (event: WebviewEvent) => void) => {
      view.addEventListener(name, handler as EventListener);
      return () => view.removeEventListener(name, handler as EventListener);
    };
    const offs = [
      on("did-start-loading", () => {
        setStatus((current) => (current.kind === "crashed" ? current : { kind: "loading" }));
        publish({ loading: true });
      }),
      on("did-stop-loading", () => {
        setStatus((current) => (current.kind === "loading" ? { kind: "ready" } : current));
        publish({ loading: false });
        syncHistory();
      }),
      on("dom-ready", () => {
        try {
          setGuestId(view.getWebContentsId());
          view.setZoomFactor(zoomRef.current);
        } catch {
          // ignore
        }
        void applyTheme();
        syncHistory();
        const pageUrl = view.getURL();
        // Restore the reading position once per page load (not for #anchors).
        if (restoredRef.current !== pageUrl && !new URL(pageUrl).hash) {
          restoredRef.current = pageUrl;
          const saved = loadLiveProgress(pageUrl);
          const id = view.getWebContentsId();
          if (saved && (saved.fraction > 0.01 || saved.quote) && window.api?.webLiveCommand) {
            const target = { fraction: saved.fraction, anchor: saved.anchor, anchorOffset: saved.anchorOffset, quote: saved.quote ?? null, quoteOffset: saved.quoteOffset ?? 0 };
            void window.api.webLiveCommand(id, { type: "restore", target }).then((done) => {
              if (!done) window.setTimeout(() => void window.api.webLiveCommand(id, { type: "restore", target }), 400);
            });
          }
        }
      }),
      on("did-navigate", (event) => {
        if (!event.url) return;
        currentUrlRef.current = event.url;
        publish({ outline: null, heading: -1 });
        const theme = loadLiveTheme(event.url);
        if (theme !== themeRef.current) {
          themeRef.current = theme;
          publish({ theme });
        }
        callbacks.current.onNavigated(event.url);
        syncHistory();
      }),
      on("did-navigate-in-page", (event) => {
        if (!event.url || event.isMainFrame === false) return;
        currentUrlRef.current = event.url;
        callbacks.current.onNavigated(event.url, view.getTitle() || undefined);
        syncHistory();
      }),
      on("page-title-updated", (event) => {
        if (event.title) callbacks.current.onTitle(event.title);
      }),
      on("page-favicon-updated", (event) => {
        const icon = event.favicons?.find((candidate) => isLiveWebUrl(candidate));
        if (icon) callbacks.current.onFavicon(icon);
      }),
      on("did-fail-load", (event) => {
        if (event.isMainFrame === false || event.errorCode === ABORTED) return;
        if (event.errorCode === BLOCKED_BY_CLIENT) {
          setStatus({ kind: "ready" });
          if (view.canGoBack()) view.goBack();
          return;
        }
        setStatus({ kind: "failed", description: event.errorDescription || String(event.errorCode ?? "") });
      }),
      on("render-process-gone", () => setStatus({ kind: "crashed" })),
      on("context-menu", (event) => {
        const params = event.params;
        if (!params) return;
        callbacks.current.onContextMenu({ x: params.x, y: params.y, linkURL: params.linkURL ?? "", selectionText: params.selectionText ?? "" });
      }),
      on("focus", () => callbacks.current.onFocus()),
    ];
    return () => offs.forEach((off) => off());
  }, [applyTheme, publish, syncHistory, webviewRef]);

  // Bridge events for this guest (selection, scroll, popups, downloads, zoom keys).
  useEffect(() => {
    if (guestId === null || !window.api?.onWebLiveEvent) return;
    return window.api.onWebLiveEvent((sender, event) => {
      if (sender !== guestId) return;
      if (event.type === "outline") {
        publish({ outline: event.headings });
        return;
      }
      if (event.type === "scroll") {
        publish({ heading: event.heading });
        saveLiveProgress(currentUrlRef.current, {
          fraction: event.fraction, anchor: event.anchor, anchorOffset: event.anchorOffset, quote: event.quote, quoteOffset: event.quoteOffset,
        });
        callbacks.current.onHostEvent(event);
        return;
      }
      if (event.type === "zoom") {
        const next = event.action === "reset" ? LIVE_ZOOM.default : zoomRef.current + (event.action === "in" ? LIVE_ZOOM.step : -LIVE_ZOOM.step);
        const value = clampLiveZoom(next);
        zoomRef.current = value;
        saveLiveZoom(tabId, value);
        try {
          webviewRef.current?.setZoomFactor(value);
        } catch {
          // ignore
        }
        publish({ zoom: value });
        return;
      }
      callbacks.current.onHostEvent(event);
    });
  }, [guestId, publish, tabId, webviewRef]);

  // The tab was sent somewhere else from outside (omnibox, tab history).
  useEffect(() => {
    const view = webviewRef.current;
    if (!view || url === currentUrlRef.current || !isLiveWebUrl(url)) return;
    currentUrlRef.current = url;
    setStatus({ kind: "loading" });
    void view.loadURL(url).catch(() => undefined);
  }, [url, webviewRef]);

  const retry = useCallback(() => {
    setStatus({ kind: "loading" });
    const view = webviewRef.current;
    if (!view) return;
    try {
      view.reload();
    } catch {
      void view.loadURL(currentUrlRef.current).catch(() => undefined);
    }
  }, [webviewRef]);

  return { status, guestId, zoomRef, retry };
}
