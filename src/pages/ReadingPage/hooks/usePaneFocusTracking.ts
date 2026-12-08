import { useEffect, useRef } from "react";

const POLL_MS = 150;

/** Reader iframes (PDF.js, EPUB) and live web pages (<webview>) own focus outside this document. */
function isFrameLike(element: Element | null): boolean {
  return element instanceof HTMLIFrameElement || element?.tagName === "WEBVIEW";
}

function paneOfFocusedFrame(): string | null {
  const element = document.activeElement;
  if (!element || !isFrameLike(element)) return null;
  return element.closest("[data-reader-pane]")?.getAttribute("data-reader-pane") ?? null;
}

/**
 * Makes the pane the user is working in the active tab, even when the
 * interaction happens inside a reader iframe (PDF.js, EPUB), which never
 * reaches React.
 *
 * Moving focus from the app into an iframe fires a window `blur`, but moving
 * it from one pane's iframe to the other's fires nothing in this document —
 * only `document.activeElement` changes. So while focus lives in an iframe and
 * two panes are on screen, the focused frame is sampled until the window gets
 * focus back.
 */
export function usePaneFocusTracking(splitVisible: boolean, activeTabId: string | null, setActiveTab: (tabId: string) => void) {
  const activeRef = useRef(activeTabId);
  activeRef.current = activeTabId;
  const setActiveRef = useRef(setActiveTab);
  setActiveRef.current = setActiveTab;

  useEffect(() => {
    let timer: number | null = null;

    const sync = () => {
      const paneId = paneOfFocusedFrame();
      if (paneId && paneId !== activeRef.current) setActiveRef.current(paneId);
    };
    const stopPolling = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const onBlur = () => {
      // activeElement is updated right after blur.
      window.requestAnimationFrame(sync);
      if (splitVisible && timer === null) {
        timer = window.setInterval(() => {
          if (!isFrameLike(document.activeElement)) {
            stopPolling();
            return;
          }
          sync();
        }, POLL_MS);
      }
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", stopPolling);
    // Focus may already be inside a pane when the split opens.
    if (splitVisible && isFrameLike(document.activeElement)) onBlur();
    return () => {
      stopPolling();
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", stopPolling);
    };
  }, [splitVisible]);
}
