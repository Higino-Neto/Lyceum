import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export interface RowLayout {
  columns: number;
  rowHeight: number;
  /** Height of what comes before the first row. */
  offset: number;
}

const topOf = (index: number, { columns, rowHeight, offset }: RowLayout) => offset + Math.floor(index / columns) * rowHeight;

/**
 * Where to scroll so that a book stays where it was when the rows change:
 * `keepIndex` when it is in sight, or else the first book that is.
 */
export function scrollAfterLayout(before: RowLayout, after: RowLayout, scrollTop: number, height: number, keepIndex: number): number {
  const place = (index: number) => topOf(index, before) - scrollTop;
  const inSight = (index: number) => place(index) + before.rowHeight > 0 && place(index) < height;
  // At the top there is nothing to hold on to: it stays at the top.
  if (scrollTop <= before.offset && !(keepIndex >= 0 && inSight(keepIndex))) return scrollTop;
  const first = Math.max(0, Math.ceil((scrollTop - before.offset) / before.rowHeight)) * before.columns;
  const index = keepIndex >= 0 && inSight(keepIndex) ? keepIndex : first;
  // All of the row in sight, even if part of it was out.
  const wanted = Math.max(0, Math.min(place(index), height - after.rowHeight));
  return Math.max(0, topOf(index, after) - wanted);
}

/** Opening a side panel changes how many books fit in a row; the one that was clicked must not leave the screen. */
export function useStableScroll({ scrollRef, layout, keepIndex }: {
  scrollRef: RefObject<HTMLElement | null>;
  layout: RowLayout;
  keepIndex: number;
}) {
  const last = useRef({ layout, scrollTop: 0, keepIndex });
  const { columns, rowHeight, offset } = layout;

  // The list draws again in the middle of a scroll event: a listener put back on each render would miss it.
  const listening = useRef<HTMLElement | null>(null);
  const onScroll = useCallback((event: Event) => { last.current.scrollTop = (event.currentTarget as HTMLElement).scrollTop; }, []);
  useEffect(() => {
    if (listening.current === scrollRef.current) return;
    listening.current?.removeEventListener("scroll", onScroll);
    listening.current = scrollRef.current;
    listening.current?.addEventListener("scroll", onScroll, { passive: true });
  });
  useEffect(() => () => {
    listening.current?.removeEventListener("scroll", onScroll);
    listening.current = null;
  }, [onScroll]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const before = last.current;
    const next = { columns, rowHeight, offset };
    // When the panel closes nothing is selected any more: the book it showed is still the one to hold.
    const index = keepIndex >= 0 ? keepIndex : before.keepIndex;
    if (element && (before.layout.columns !== columns || before.layout.rowHeight !== rowHeight)) {
      element.scrollTop = scrollAfterLayout(before.layout, next, before.scrollTop, element.clientHeight, index);
      before.scrollTop = element.scrollTop;
    }
    last.current = { layout: next, scrollTop: before.scrollTop, keepIndex: index };
  }, [columns, keepIndex, offset, rowHeight, scrollRef]);
}
