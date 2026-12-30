import { useEffect, useRef, type DependencyList } from "react";

/** A button that disables itself drops the focus out of the dialog, and Escape with it. `changes`: what may disable one. */
export function useKeepFocus<T extends HTMLElement>(changes: DependencyList) {
  const inside = useRef<T>(null);
  useEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.matches(":disabled")) inside.current?.closest<HTMLElement>("[role=dialog]")?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- given by who uses it
  }, changes);
  return inside;
}
