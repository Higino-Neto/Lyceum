import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import useMediaQuery from "../../../hooks/useMediaQuery";

/** Between the cards of the page. */
const PANE_GAP = 8;

export type LibraryPane = "sidebar" | "details" | "preview";

/**
 * Widths of the folder sidebar, detail panel and reading preview (resizable,
 * remembered), and whether each one is a drawer at the current window size.
 */
export function useLibraryLayout() {
  const [showSidebar, setShowSidebar] = useLocalStorage("library_showSidebar", true);
  const [sidebarWidth, setSidebarWidth] = useLocalStorage("library_sidebarWidth", 256);
  const [detailPanelWidth, setDetailPanelWidth] = useLocalStorage("library_detailPanelWidth", 320);
  const [readingPreviewWidth, setReadingPreviewWidth] = useLocalStorage("library_readingPreviewWidth", 520);
  const sidebarIsDrawer = useMediaQuery("(max-width: 1279px)");
  const rightPanelsAreDrawer = useMediaQuery("(max-width: 1023px)");
  const compactHeader = useMediaQuery("(max-width: 639px)");
  const previousSidebarDrawerRef = useRef(sidebarIsDrawer);

  useEffect(() => {
    const wasDrawer = previousSidebarDrawerRef.current;
    if (sidebarIsDrawer && !wasDrawer) {
      setShowSidebar(false);
    } else if (!sidebarIsDrawer && wasDrawer) {
      setShowSidebar(true);
    }
    previousSidebarDrawerRef.current = sidebarIsDrawer;
  }, [setShowSidebar, sidebarIsDrawer]);

  // The folder tree is the primary library navigation. Always expose it on
  // desktop startup; drawer-sized layouts keep their non-obstructive default.
  useEffect(() => {
    if (!sidebarIsDrawer) setShowSidebar(true);
  }, [setShowSidebar, sidebarIsDrawer]);

  const startPaneResize = (pane: LibraryPane, event: ReactPointerEvent) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const startWidth =
      pane === "sidebar"
        ? sidebarWidth
        : pane === "details"
          ? detailPanelWidth
          : readingPreviewWidth;
    const shellRect =
      document.querySelector("[data-library-shell]")?.getBoundingClientRect() ??
      document.body.getBoundingClientRect();
    const previewRect =
      document.querySelector("[data-library-preview]")?.getBoundingClientRect();
    const detailsRightBoundary =
      pane === "details" && previewRect ? previewRect.left - PANE_GAP : shellRect.right;
    const availableWidth =
      pane === "details" ? detailsRightBoundary - shellRect.left : shellRect.width;
    const minWidth = pane === "sidebar" ? 220 : pane === "preview" ? 380 : 300;
    const maxWidth =
      pane === "sidebar"
        ? 420
        : pane === "preview"
          ? Math.max(minWidth, Math.min(900, shellRect.width - 420))
          : Math.max(minWidth, Math.min(760, availableWidth - 420));
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMove = (moveEvent: PointerEvent) => {
      const rightBoundary = pane === "details" ? detailsRightBoundary : shellRect.right;
      const nextWidth = pane === "details" || pane === "preview"
        ? Math.min(maxWidth, Math.max(minWidth, rightBoundary - moveEvent.clientX))
        : Math.min(
            maxWidth,
            Math.max(minWidth, startWidth + moveEvent.clientX - startX),
          );

      if (pane === "sidebar") {
        setSidebarWidth(nextWidth);
      } else if (pane === "details") {
        setDetailPanelWidth(nextWidth);
      } else {
        setReadingPreviewWidth(nextWidth);
      }
    };

    const handleUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  return {
    showSidebar,
    setShowSidebar,
    sidebarWidth,
    detailPanelWidth,
    readingPreviewWidth,
    sidebarIsDrawer,
    rightPanelsAreDrawer,
    compactHeader,
    startPaneResize,
  };
}
