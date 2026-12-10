export interface TapSequencerOptions {
  /** Runs at once on every tap: the reader never waits to see if a second tap follows. */
  onSingle: () => void;
  /** A second tap arrived in time: undo what the first one did, then handle the double tap. */
  onDouble: (point: { x: number; y: number }) => void;
  windowMs?: number;
  slopPx?: number;
  now?: () => number;
}

/**
 * Single taps act immediately; a quick second tap at the same spot turns the
 * pair into a double tap (the caller undoes the first tap's effect in
 * `onDouble`). This keeps the menu instant while leaving room for double-tap
 * zoom.
 */
export function createTapSequencer({ onSingle, onDouble, windowMs = 300, slopPx = 32, now = () => performance.now() }: TapSequencerOptions) {
  let last: { time: number; x: number; y: number } | null = null;
  return {
    tap(x: number, y: number): "single" | "double" {
      const time = now();
      if (last && time - last.time <= windowMs && Math.hypot(x - last.x, y - last.y) <= slopPx) {
        last = null;
        onDouble({ x, y });
        return "double";
      }
      last = { time, x, y };
      onSingle();
      return "single";
    },
    /** Forget the pending first tap (a page turn or scroll happened in between). */
    reset() { last = null; },
  };
}
