import { useCallback, useEffect, useState } from "react";

const CHECK_EVERY_MS = 250;
/** Time to get to the bar, which comes in sliding. */
const FIRST_LOOK_MS = 900;

/** Between a bar and the edge of the window there are other bars and the frame. */
const ABOVE_PX = 110;
/** Still at a bar just under it: it moves up when the bars of the app above it go. */
const NEAR_PX = 44;

/** Where the pointer was last; none once it left the window. */
let pointer: { x: number; y: number; target?: EventTarget | null } | null = null;
if (typeof window !== "undefined") {
  const follow = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY, target: event.target };
  };
  // Entering a book, which is another document, is the last this one hears.
  for (const type of ["pointermove", "pointerover"] as const) window.addEventListener(type, follow, { capture: true, passive: true });
  document.documentElement.addEventListener("pointerleave", () => { pointer = null; });
}

/** Said by a book whose pages the pointer is over. */
export function pointerOverPages(x: number, y: number): void {
  pointer = { x, y };
}

/** In use: under the pointer (or between it and the top), being typed in, or with a menu open. */
function inUse(selector: string): boolean {
  // Other books than ours do not say where the pointer is over them.
  const pages = pointer?.target instanceof HTMLIFrameElement ? pointer.target : null;
  const known = pages && pages.dataset.tellsPointer === undefined ? null : pointer;
  const overPages = pages !== null || pointer?.target === undefined;
  return Array.from(document.querySelectorAll(selector)).some((bar) => {
    const { left, right, top, bottom } = bar.getBoundingClientRect();
    return (
      (known !== null && known.x >= left && known.x <= right &&
        known.y <= bottom + NEAR_PX && known.y >= top - (overPages ? 0 : ABOVE_PX)) ||
      bar.querySelector('[aria-haspopup][aria-expanded="true"], [data-state="open"]') !== null ||
      (document.hasFocus() && bar.contains(document.activeElement) && document.activeElement!.matches("input, textarea"))
    );
  });
}

/**
 * A hidden bar, shown for as long as it is in use. It looks for itself whether
 * it still is: over the pages of a book, which are another document, nothing
 * tells when the pointer left.
 */
export function usePeek(selector: string) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    let timer = window.setTimeout(function look() {
      if (inUse(selector)) timer = window.setTimeout(look, CHECK_EVERY_MS);
      else setShown(false);
    }, FIRST_LOOK_MS);
    return () => window.clearTimeout(timer);
  }, [selector, shown]);
  const reveal = useCallback(() => setShown(true), []);
  const conceal = useCallback(() => setShown(false), []);
  return { shown, reveal, conceal };
}
