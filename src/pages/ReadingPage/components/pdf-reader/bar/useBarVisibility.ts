import { useCallback, useEffect, useState } from "react";
import { useReaderChromeOverlay } from "../../../../../features/reader-tabs/readerChrome";
import { usePeek } from "../../../../../features/reader-tabs/usePeek";

/** Height of the bars above a book: going over them is going to the top. */
const ABOVE_PX = 110;
const KEY = "lyceum:reader-bar-auto-hide";

function load() {
  try {
    return localStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * The reader bar stays, or (its own auto-hide, fullscreen) comes over the page
 * when the pointer reaches the top: by itself, or under the tabs when they were
 * hidden too, all of them together. `busy`: something of the bar is in use.
 */
export function useBarVisibility(fullscreen: boolean, busy: boolean, paneId: string) {
  const [autoHide, setAutoHide] = useState(load);
  const { shown, reveal, conceal } = usePeek(`[data-reader-bar="${paneId}"], [data-reader-chrome]`);
  const below = useReaderChromeOverlay();
  const hides = autoHide || fullscreen;

  // A fast pointer jumps over the edge itself.
  useEffect(() => {
    if (!hides) return;
    const onMove = ({ clientX, clientY }: PointerEvent) => {
      const edge = document.querySelector(`[data-reader-edge="${paneId}"]`)?.getBoundingClientRect();
      if (edge && clientX >= edge.left && clientX <= edge.right && clientY <= edge.bottom && clientY >= edge.top - ABOVE_PX) reveal();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [hides, paneId, reveal]);

  const toggle = useCallback(() => {
    setAutoHide((current) => {
      try {
        localStorage.setItem(KEY, String(!current));
      } catch {
        // Until the book is closed.
      }
      return !current;
    });
    conceal();
  }, [conceal]);

  return { autoHide, toggle, hides, visible: !hides || shown || busy || below > 0, below, reveal };
}
