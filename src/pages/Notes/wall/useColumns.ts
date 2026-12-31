import { useLayoutEffect, useState } from "react";

/** Side of a closed note and the space between two, as in wall.css. */
const NOTE = 228;
const GAP = 26;
const NARROW = "(max-width: 900px)";

/** The sides are the least a note may have; `narrow` is for small windows. */
interface ColumnSizes {
  note: number;
  gap: number;
  narrow: { note: number; gap: number };
}

const NOTES: ColumnSizes = { note: NOTE, gap: GAP, narrow: { note: 160, gap: 16 } };

export interface WallSize {
  columns: number;
  note: number;
  gap: number;
}

/** How many notes fit side by side. */
export function useColumns({ note, gap: wideGap, narrow: small }: ColumnSizes = NOTES) {
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState<WallSize>({ columns: 4, note, gap: wideGap });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const narrow = window.matchMedia(NARROW).matches;
      const gap = narrow ? small.gap : wideGap;
      const columns = Math.max(1, Math.floor((element.clientWidth + gap) / ((narrow ? small.note : note) + gap)));
      setSize((now) => (now.columns === columns && now.gap === gap ? now : { columns, note, gap }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, note, small, wideGap]);
  return { element, ref, size };
}
