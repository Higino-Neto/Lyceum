import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

/** A box in the coordinates of the whole list, and not of the part in sight. */
export interface Box { left: number; top: number; right: number; bottom: number }

/** Pixels before a press becomes a box. */
const SLACK = 4;
/** Distance to an edge from which the list scrolls by itself. */
const EDGE = 36;
const NOT_EMPTY = "[data-book], button, a, input, label, [role=menu], [role=columnheader], [data-no-selection-box]";

/** Drawing a box from an empty spot, as in a file manager. A plain click on an empty spot lets go of everything. */
export function useSelectionBox({ scrollRef, enabled, onStart, onChange, onEmptyClick }: {
  scrollRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  /** `add`: Ctrl or Shift was held. */
  onStart: (add: boolean) => void;
  onChange: (box: Box) => void;
  onEmptyClick: () => void;
}) {
  const [box, setBox] = useState<Box | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef({ onChange, onEmptyClick });
  latest.current = { onChange, onEmptyClick };
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const list = scrollRef.current;
    if (!enabled || !list || event.button !== 0 || event.pointerType === "touch") return;
    if ((event.target as Element).closest(NOT_EMPTY)) return;
    const frame = list.getBoundingClientRect();
    // On the scroll bar.
    if (event.clientX >= frame.left + list.clientWidth || event.clientY >= frame.top + list.clientHeight) return;
    const add = event.ctrlKey || event.metaKey || event.shiftKey;
    const pointer = { x: event.clientX, y: event.clientY };
    const from = { x: pointer.x - frame.left + list.scrollLeft, y: pointer.y - frame.top + list.scrollTop };
    let drawing = false;
    let timer = 0;

    const draw = () => {
      const area = list.getBoundingClientRect();
      const x = Math.max(0, Math.min(list.scrollWidth, pointer.x - area.left + list.scrollLeft));
      const y = Math.max(0, Math.min(list.scrollHeight, pointer.y - area.top + list.scrollTop));
      const next = { left: Math.min(from.x, x), top: Math.min(from.y, y), right: Math.max(from.x, x), bottom: Math.max(from.y, y) };
      setBox(next);
      latest.current.onChange(next);
    };
    const scroll = () => {
      const area = list.getBoundingClientRect();
      const above = area.top + EDGE - pointer.y;
      const below = pointer.y - (area.bottom - EDGE);
      const step = above > 0 ? -Math.min(24, above / 2) : below > 0 ? Math.min(24, below / 2) : 0;
      if (step) {
        list.scrollTop += step;
        draw();
      }
      timer = requestAnimationFrame(scroll);
    };
    const onMove = (moved: PointerEvent) => {
      pointer.x = moved.clientX;
      pointer.y = moved.clientY;
      if (!drawing) {
        if (Math.hypot(moved.clientX - event.clientX, moved.clientY - event.clientY) < SLACK) return;
        drawing = true;
        onStart(add);
        document.body.style.userSelect = "none";
        timer = requestAnimationFrame(scroll);
      }
      draw();
    };
    const end = () => {
      stop.current?.();
      if (!drawing && !add) latest.current.onEmptyClick();
    };
    stop.current = () => {
      stop.current = null;
      cancelAnimationFrame(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.body.style.userSelect = "";
      setBox(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return {
    onPointerDown,
    element: box && (
      <div
        aria-hidden
        className="pointer-events-none absolute z-40 rounded-sm border border-primary bg-primary/15"
        style={{ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }}
      />
    ),
  };
}
