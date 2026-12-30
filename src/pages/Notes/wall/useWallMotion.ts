import { useCallback, useLayoutEffect, useRef } from "react";

const ITEMS = "[data-note], [data-blank]";
const FAR = 300;

/**
 * Moves the notes to their new places when one opens or closes. Call `capture`
 * right before the change; the note grown keeps its height on the screen, and
 * the wall only scrolls as much as it takes to see all of it.
 */
export function useWallMotion(wall: HTMLElement | null, scroller: HTMLElement | null, openId: string | null, layout: unknown) {
  const before = useRef<{ places: Map<string, DOMRect>; anchor: string | null } | null>(null);

  const capture = useCallback((anchor: string | null) => {
    if (!wall) return;
    const places = new Map<string, DOMRect>();
    for (const element of wall.querySelectorAll<HTMLElement>(ITEMS)) places.set(element.dataset.note ?? "blank", element.getBoundingClientRect());
    before.current = { places, anchor };
  }, [wall]);

  useLayoutEffect(() => {
    const last = before.current;
    before.current = null;
    if (!last || !wall || !scroller) return;
    const find = (id: string) => wall.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"]`);
    const anchor = last.anchor ? find(last.anchor) : null;
    const was = last.anchor ? last.places.get(last.anchor) : undefined;
    if (anchor && was) scroller.scrollTop += anchor.getBoundingClientRect().top - was.top;
    const opened = openId ? find(openId) : null;
    if (opened) reveal(opened, scroller);

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const element of wall.querySelectorAll<HTMLElement>(ITEMS)) {
      const from = last.places.get(element.dataset.note ?? "blank");
      if (!from) continue;
      const to = element.getBoundingClientRect();
      if (to.top > window.innerHeight + FAR || to.bottom < -FAR) continue;
      const [x, y] = [from.left - to.left, from.top - to.top];
      if (Math.abs(x) + Math.abs(y) + Math.abs(from.width - to.width) < 2) continue;
      const grows = element === opened;
      element.animate([
        { transform: `translate(${x}px, ${y}px)${grows ? ` scale(${from.width / to.width}, ${from.height / to.height})` : ""}`, transformOrigin: "0 0" },
        { transform: "none", transformOrigin: "0 0" },
      ], { duration: 230, easing: "cubic-bezier(.2,.8,.2,1)" });
      if (grows) for (const part of element.children) part.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 260 });
    }
  }, [openId, layout, scroller, wall]);

  return capture;
}

/** Room for the header and for the name of the chapter, which stay on top. */
const TOP = 118;
const BOTTOM = 24;

/** Scrolls only as much as it takes to see the whole of a note, or its start when it does not fit. */
export function reveal(element: HTMLElement, scroller: HTMLElement) {
  const view = scroller.getBoundingClientRect();
  const place = element.getBoundingClientRect();
  let move = Math.max(0, place.bottom - (view.bottom - BOTTOM));
  if (place.top - move < view.top + TOP) move = place.top - view.top - TOP;
  if (Math.abs(move) > 1) scroller.scrollTop += move;
}
