import { useCallback, useEffect, useRef, useState } from "react";
import { useReaderChromeOverlay } from "../../../../../features/reader-tabs/readerChrome";

const KEY = "lyceum:reader-bar-auto-hide";
const HIDE_DELAY_MS = 450;

function load() {
  try {
    return localStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * The reader bar stays, or (its own auto-hide, fullscreen) comes over the page
 * when the pointer reaches the top. `busy`: something of the bar is in use.
 */
export function useBarVisibility(fullscreen: boolean, busy: boolean) {
  const [autoHide, setAutoHide] = useState(load);
  const [peek, setPeek] = useState(false);
  const below = useReaderChromeOverlay();
  const timer = useRef(0);
  const hides = autoHide || fullscreen;

  const reveal = useCallback(() => {
    window.clearTimeout(timer.current);
    setPeek(true);
  }, []);
  const leave = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(false), HIDE_DELAY_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const toggle = useCallback(() => {
    setAutoHide((current) => {
      try {
        localStorage.setItem(KEY, String(!current));
      } catch {
        // Until the book is closed.
      }
      return !current;
    });
    setPeek(false);
  }, []);

  return { autoHide, toggle, hides, visible: !hides || peek || busy || (fullscreen && below > 0), below, reveal, leave };
}
