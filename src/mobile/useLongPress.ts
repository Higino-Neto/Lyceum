import { useEffect, useMemo, useRef, type PointerEvent, type SyntheticEvent } from "react";

const HOLD_MS = 420;
const SLOP = 10;

/** Press and hold on list items. `consumed()` is true for the click that ends a hold. */
export function useLongPress(onHold: (id: string) => void) {
  const callback = useRef(onHold);
  callback.current = onHold;
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const held = useRef(false);

  const handlers = useMemo(() => {
    const cancel = () => {
      if (press.current) window.clearTimeout(press.current.timer);
      press.current = null;
    };
    return {
      cancel,
      consumed: () => {
        const value = held.current;
        held.current = false;
        return value;
      },
      bind: (id: string) => ({
        onPointerDown: (event: PointerEvent) => {
          cancel();
          held.current = false;
          press.current = {
            x: event.clientX,
            y: event.clientY,
            timer: window.setTimeout(() => {
              press.current = null;
              held.current = true;
              navigator.vibrate?.(12);
              callback.current(id);
            }, HOLD_MS),
          };
        },
        onPointerMove: (event: PointerEvent) => {
          if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > SLOP) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        onContextMenu: (event: SyntheticEvent) => event.preventDefault(),
      }),
    };
  }, []);

  useEffect(() => handlers.cancel, [handlers]);
  return handlers;
}
