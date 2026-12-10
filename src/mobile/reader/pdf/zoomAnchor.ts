import { capturePdfAnchor, restorePdfAnchor } from "../../pdfViewport";
import type { ReaderPoint } from "../../readerModel";

interface ScalableViewer {
  updateScale(options: { scaleFactor: number }): void;
}

/**
 * Changes the zoom while keeping the same spot of the same page under the
 * given screen point (the fingers, or the viewport centre). The anchor is a
 * position inside a page, so gaps between pages (which do not scale) cannot
 * make the document drift to another page.
 */
export function zoomKeepingAnchor(viewer: ScalableViewer, viewport: HTMLElement, scaleFactor: number, point?: ReaderPoint) {
  if (!Number.isFinite(scaleFactor) || Math.abs(scaleFactor - 1) < 0.001) return;
  const anchor = capturePdfAnchor(viewport, point);
  viewer.updateScale({ scaleFactor });
  restorePdfAnchor(viewport, anchor);
}
