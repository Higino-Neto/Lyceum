import { useCallback, useEffect, useRef, useState } from "react";
import { setReaderChromeAutoHide, setReaderImmersive } from "../../../features/reader-tabs/readerChrome";

/** Pointer this close to the top edge reveals the hidden toolbar. */
const PEEK_EDGE_PX = 6;
/** Chrome height (strip + toolbar); leaving it hides the peeked toolbar again. */
const PEEK_AREA_PX = 96;
const PEEK_HIDE_DELAY_MS = 450;
const AUTO_HIDE_KEY = "lyceum:reader-chrome-auto-hide";

function loadAutoHide() {
  try {
    return localStorage.getItem(AUTO_HIDE_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Two ways to give the page the whole reader:
 *  - auto-hide (the focus button): the tab strip and toolbar slide away and
 *    come back when the pointer reaches the top edge, like the sidebar's
 *    auto-hide. Remembered between sessions; the window is left alone.
 *  - fullscreen (F11): the window goes fullscreen and the app shell hides too.
 * Always restored on unmount.
 */
export function useReaderFocusMode(enabled: boolean) {
  const [autoHide, setAutoHide] = useState(() => enabled && loadAutoHide());
  const [fullscreen, setFullscreen] = useState(false);
  const [peek, setPeek] = useState(false);
  const fullscreenRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const chromeHidden = enabled && (autoHide || fullscreen);

  useEffect(() => {
    setReaderChromeAutoHide(chromeHidden);
    return () => setReaderChromeAutoHide(false);
  }, [chromeHidden]);

  const applyFullscreen = useCallback((next: boolean) => {
    if (fullscreenRef.current === next) return;
    fullscreenRef.current = next;
    setFullscreen(next);
    setPeek(false);
    setReaderImmersive(next);
    void window.api?.windowSetFullScreen?.(next);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (enabled) applyFullscreen(!fullscreenRef.current);
  }, [applyFullscreen, enabled]);

  const toggleAutoHide = useCallback(() => {
    if (!enabled) return;
    setAutoHide((current) => {
      const next = !current;
      try {
        localStorage.setItem(AUTO_HIDE_KEY, String(next));
      } catch {
        // Preference only.
      }
      return next;
    });
    setPeek(false);
  }, [enabled]);

  const exitFocusMode = useCallback(() => applyFullscreen(false), [applyFullscreen]);

  // Leaving fullscreen from the OS (or another app) also leaves it here.
  useEffect(() => {
    const unsubscribe = window.api?.onFullScreenChanged?.((value) => {
      if (!value && fullscreenRef.current) {
        fullscreenRef.current = false;
        setFullscreen(false);
        setPeek(false);
        setReaderImmersive(false);
      }
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    return () => {
      if (fullscreenRef.current) {
        setReaderImmersive(false);
        void window.api?.windowSetFullScreen?.(false);
      }
    };
  }, []);

  const clearHide = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  /** The pointer left the revealed chrome (into a page, a PDF frame…): hide it shortly. */
  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      // Keep the toolbar while the user is typing in it (e.g. Ctrl+L).
      if (document.activeElement?.closest("[data-reader-chrome]")) return;
      setPeek(false);
    }, PEEK_HIDE_DELAY_MS);
  }, []);

  const reveal = useCallback(() => {
    clearHide();
    setPeek(true);
  }, [clearHide]);

  useEffect(() => {
    if (!chromeHidden) return;
    // Live pages and the PDF viewer are separate documents: the window never
    // sees the pointer over them, so the hot strip and the chrome's own
    // enter/leave events do most of the work; this covers the rest.
    const onMove = (event: PointerEvent) => {
      // The chrome itself decides first: the app bar can push it further down.
      if ((event.target as Element | null)?.closest?.("[data-reader-chrome]")) clearHide();
      else if (event.clientY <= PEEK_EDGE_PX) reveal();
      else if (event.clientY > PEEK_AREA_PX) scheduleHide();
      else clearHide();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      clearHide();
      window.removeEventListener("pointermove", onMove);
    };
  }, [chromeHidden, clearHide, reveal, scheduleHide]);

  return {
    /** The chrome is hidden (auto-hide or fullscreen). */
    focusMode: chromeHidden,
    autoHide,
    fullscreen,
    peek,
    setPeek,
    reveal,
    scheduleHide,
    clearHide,
    toggleAutoHide,
    toggleFullscreen,
    toggleFocusMode: toggleFullscreen,
    exitFocusMode,
  };
}
