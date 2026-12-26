import { useLayoutEffect, useRef, useState } from "react";

/**
 * How many children of a wrapping row stay on its first line; the rest are
 * offered in a menu. The row must be `flex-wrap` with the height of one line
 * and `overflow-hidden`. `key` changes when the children do.
 */
export function useFittingCount<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null);
  const [count, setCount] = useState(Number.MAX_SAFE_INTEGER);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const measure = () => {
      const children = [...row.children] as HTMLElement[];
      // Not even one: the row would show a piece of it.
      if (children[0] && children[0].offsetWidth > row.clientWidth) {
        setCount(0);
        return;
      }
      const first = children[0]?.offsetTop ?? 0;
      const wrapped = children.findIndex((child) => child.offsetTop > first + 4);
      setCount(wrapped < 0 ? children.length : wrapped);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const child of row.children) observer.observe(child);
    return () => observer.disconnect();
  }, [key]);
  return [ref, count] as const;
}
