import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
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

/**
 * True when `target` sits in a floating layer opened from inside a popover
 * (a Select list or menu portaled to <body>): clicks there are not "outside".
 */
export function isInFloatingLayer(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest("[data-radix-popper-content-wrapper], [data-lyceum-floating]"));
}

const MARGIN = 8;
const MIN_CARD_HEIGHT = 160;

/**
 * Where the window's own bar ends. Electron moves the window with what is
 * pressed there, so nothing of a card may be over it: not even its close button.
 */
export function topOfContent(): number {
  const bar = document.querySelector("[data-window-bar]")?.getBoundingClientRect();
  return Math.max(0, bar?.bottom ?? 0);
}

export type AnchoredSide = "below" | "above";

export interface AnchoredPlacement {
  left: number;
  /** Set when below the anchor: the card grows downwards. */
  top?: number;
  /** Set when above the anchor: the card grows upwards, its bottom stays put. */
  bottom?: number;
  maxHeight: number;
  side: AnchoredSide;
}

/**
 * Places a card next to an anchor on a side that never changes afterwards:
 * when the content grows (definitions open, a translation arrives) the card
 * grows away from the anchor and scrolls inside, instead of jumping from
 * below the selection to above it.
 */
export function placeAnchored(
  anchor: ViewportRect,
  size: { width: number; height: number },
  side?: AnchoredSide,
  viewport: { width: number; height: number } = { width: window.innerWidth, height: window.innerHeight },
  gap = 10,
  ceiling = topOfContent(),
): AnchoredPlacement {
  const margin = MARGIN;
  const left = Math.max(margin, Math.min(viewport.width - size.width - margin, anchor.left + anchor.width / 2 - size.width / 2));
  const roomBelow = viewport.height - (anchor.top + anchor.height + gap) - margin;
  const lowest = ceiling + margin;
  const roomAbove = anchor.top - gap - lowest;
  // A selection as tall as the window leaves no side free: the card goes over the end of it.
  if (Math.max(roomBelow, roomAbove) < MIN_CARD_HEIGHT) {
    return { left, bottom: margin, maxHeight: Math.max(MIN_CARD_HEIGHT, viewport.height - lowest - margin), side: side ?? "below" };
  }
  const chosen: AnchoredSide = side ?? (size.height <= roomBelow || roomBelow >= roomAbove || roomBelow >= 320 ? "below" : "above");
  if (chosen === "below") {
    return { left, top: anchor.top + anchor.height + gap, maxHeight: roomBelow, side: chosen };
  }
  return { left, bottom: viewport.height - (anchor.top - gap), maxHeight: roomAbove, side: chosen };
}

/** Keeps a fixed-position card anchored with `placeAnchored` (side chosen once per anchor). */
export function useAnchoredPlacement(ref: RefObject<HTMLElement | null>, anchor: ViewportRect): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ left: -9999, top: -9999 });
  const side = useRef<AnchoredSide | null>(null);
  useLayoutEffect(() => {
    side.current = null;
    const element = ref.current;
    if (!element) return;
    const place = () => {
      const placement = placeAnchored(anchor, { width: element.offsetWidth, height: element.scrollHeight }, side.current ?? undefined);
      side.current = placement.side;
      setStyle({ left: placement.left, top: placement.top, bottom: placement.bottom, maxHeight: placement.maxHeight });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor, ref]);
  return style;
}
