import { useLayoutEffect, useState } from "react";

/** Side of a closed note and the space between two, as in wall.css. */
const NOTE = 228;
const GAP = 26;
const NARROW = { width: 160, gap: 16, query: "(max-width: 900px)" };

export interface WallSize {
  columns: number;
  note: number;
  gap: number;
}

/** How many notes fit side by side. */
export function useColumns() {
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState<WallSize>({ columns: 4, note: NOTE, gap: GAP });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const narrow = window.matchMedia(NARROW.query).matches;
      const gap = narrow ? NARROW.gap : GAP;
      const columns = Math.max(1, Math.floor((element.clientWidth + gap) / ((narrow ? NARROW.width : NOTE) + gap)));
      setSize((now) => (now.columns === columns && now.gap === gap ? now : { columns, note: NOTE, gap }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { element, ref, size };
}
