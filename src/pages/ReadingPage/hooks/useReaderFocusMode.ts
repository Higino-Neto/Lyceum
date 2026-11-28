import { useCallback, useEffect, useRef, useState } from "react";
import { setReaderImmersive } from "../../../features/reader-tabs/readerChrome";

/** Pointer this close to the top edge reveals the hidden toolbar in focus mode. */
const PEEK_EDGE_PX = 6;
/** Chrome height (strip + toolbar); leaving it hides the peeked toolbar again. */
const PEEK_AREA_PX = 96;
const PEEK_HIDE_DELAY_MS = 450;

/**
 * Focus mode for the reading workspace: hides the app shell and the reader
 * chrome and puts the window in real fullscreen. Moving the pointer to the
 * top edge "peeks" the toolbar. Always restored on unmount.
 */
export function useReaderFocusMode(enabled: boolean) {
  const [focusMode, setFocusMode] = useState(false);
  const [peek, setPeek] = useState(false);
  const focusModeRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);

  const apply = useCallback((next: boolean) => {
    if (focusModeRef.current === next) return;
    focusModeRef.current = next;
    setFocusMode(next);
    setPeek(false);
    setReaderImmersive(next);
    void window.api?.windowSetFullScreen?.(next);
  }, []);

  const toggleFocusMode = useCallback(() => {
    if (enabled) apply(!focusModeRef.current);
  }, [apply, enabled]);

  const exitFocusMode = useCallback(() => apply(false), [apply]);

  // Leaving fullscreen from the OS (or another app) also leaves focus mode.
  useEffect(() => {
    const unsubscribe = window.api?.onFullScreenChanged?.((fullScreen) => {
      if (!fullScreen && focusModeRef.current) {
        focusModeRef.current = false;
        setFocusMode(false);
        setPeek(false);
        setReaderImmersive(false);
      }
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    return () => {
      if (focusModeRef.current) {
        setReaderImmersive(false);
        void window.api?.windowSetFullScreen?.(false);
      }
    };
  }, []);

  useEffect(() => {
    if (!focusMode) return;
    const clearHide = () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
    const onMove = (event: PointerEvent) => {
      if (event.clientY <= PEEK_EDGE_PX) {
        clearHide();
        setPeek(true);
      } else if (event.clientY > PEEK_AREA_PX && !hideTimerRef.current) {
        // Keep the toolbar while the user is typing in it (e.g. Ctrl+L).
        if (document.activeElement?.closest("[data-reader-chrome]")) return;
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          setPeek(false);
        }, PEEK_HIDE_DELAY_MS);
      } else if (event.clientY <= PEEK_AREA_PX) {
        clearHide();
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      clearHide();
      window.removeEventListener("pointermove", onMove);
    };
  }, [focusMode]);

  return { focusMode, peek, setPeek, toggleFocusMode, exitFocusMode };
}
