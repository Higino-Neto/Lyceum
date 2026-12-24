import { useCallback, useEffect, useRef, useState } from "react";
import { usePeek } from "../../../features/reader-tabs/usePeek";
import { setReaderChromeAutoHide, setReaderImmersive } from "../../../features/reader-tabs/readerChrome";

/** Pointer this close to the top edge reveals the hidden toolbar. */
const PEEK_EDGE_PX = 6;
/** Every bar over the pages: they come and go together. */
const BARS = "[data-reader-chrome]";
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
  const { shown: peek, reveal, conceal } = usePeek(BARS);
  const fullscreenRef = useRef(false);
  const chromeHidden = enabled && (autoHide || fullscreen);

  useEffect(() => {
    setReaderChromeAutoHide(chromeHidden);
    return () => setReaderChromeAutoHide(false);
  }, [chromeHidden]);

  const applyFullscreen = useCallback((next: boolean) => {
    if (fullscreenRef.current === next) return;
    fullscreenRef.current = next;
    setFullscreen(next);
    conceal();
    setReaderImmersive(next);
    void window.api?.windowSetFullScreen?.(next);
  }, [conceal]);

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
    conceal();
  }, [conceal, enabled]);

  const exitFocusMode = useCallback(() => applyFullscreen(false), [applyFullscreen]);

  // Leaving fullscreen from the OS (or another app) also leaves it here.
  useEffect(() => {
    const unsubscribe = window.api?.onFullScreenChanged?.((value) => {
      if (!value && fullscreenRef.current) {
        fullscreenRef.current = false;
        setFullscreen(false);
        conceal();
        setReaderImmersive(false);
      }
    });
    return () => unsubscribe?.();
  }, [conceal]);

  useEffect(() => {
    return () => {
      if (fullscreenRef.current) {
        setReaderImmersive(false);
        void window.api?.windowSetFullScreen?.(false);
      }
    };
  }, []);

  useEffect(() => {
    if (!chromeHidden) return;
    // Along the frame of the window, above the strip that covers the rest.
    const onMove = (event: PointerEvent) => {
      if (event.clientY <= PEEK_EDGE_PX) reveal();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [chromeHidden, reveal]);

  return {
    /** The chrome is hidden (auto-hide or fullscreen). */
    focusMode: chromeHidden,
    autoHide,
    fullscreen,
    peek,
    reveal,
    toggleAutoHide,
    toggleFullscreen,
    toggleFocusMode: toggleFullscreen,
    exitFocusMode,
  };
}
