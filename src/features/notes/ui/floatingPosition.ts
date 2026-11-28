export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Places a floating box of `size` next to `anchor` (both in viewport pixels):
 * below it when there is room, above otherwise, always inside the viewport.
 */
export function placeNear(
  anchor: ViewportRect,
  size: { width: number; height: number },
  viewport: { width: number; height: number } = { width: window.innerWidth, height: window.innerHeight },
  gap = 10,
): { left: number; top: number } {
  const margin = 8;
  const left = Math.max(margin, Math.min(viewport.width - size.width - margin, anchor.left + anchor.width / 2 - size.width / 2));
  const below = anchor.top + anchor.height + gap;
  const above = anchor.top - size.height - gap;
  const top = below + size.height + margin <= viewport.height || above < margin
    ? Math.min(below, viewport.height - size.height - margin)
    : above;
  return { left, top: Math.max(margin, top) };
}
