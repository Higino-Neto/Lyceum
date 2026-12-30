import { useLayoutEffect, useState } from "react";

/** Side of a closed note and the space between two, as in wall.css. */
export const NOTE = 228;
export const GAP = 26;

/** How many notes fit side by side. */
export function useColumns() {
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [columns, setColumns] = useState(4);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setColumns(Math.max(1, Math.floor((element.clientWidth + GAP) / (NOTE + GAP))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { element, ref, columns };
}
