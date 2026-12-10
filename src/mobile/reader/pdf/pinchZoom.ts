export interface PinchState {
  startDistance: number;
  focusX: number;
  focusY: number;
  ratio: number;
}

export function clampRatio(currentScale: number, ratio: number, min = 0.5, max = 5) {
  const target = Math.min(max, Math.max(min, currentScale * ratio));
  return target / currentScale;
}

/**
 * Where the content point under the fingers ends up after scaling by `ratio`
 * around that point: the scroll offsets that keep it fixed on screen.
 */
export function scrollAfterZoom(scrollLeft: number, scrollTop: number, focusX: number, focusY: number, ratio: number) {
  return {
    left: Math.max(0, (scrollLeft + focusX) * ratio - focusX),
    top: Math.max(0, (scrollTop + focusY) * ratio - focusY),
  };
}

interface PinchOptions {
  viewport: HTMLElement;
  content: HTMLElement;
  getScale: () => number;
  /** One real re-render at the final scale, after the fingers lift. */
  commit: (ratio: number, focus: { x: number; y: number }) => void;
  onStart?: () => void;
}

/**
 * Pinch-to-zoom without re-rendering per frame: while fingers move the
 * already-rendered pages are scaled with a CSS transform (compositor only,
 * no React state, no layout); on release the viewer renders once.
 */
export function attachPinchZoom({ viewport, content, getScale, commit, onStart }: PinchOptions) {
  let state: PinchState | null = null;
  let frame = 0;
  const distance = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

  const apply = () => {
    frame = 0;
    if (!state) return;
    const originX = viewport.scrollLeft + state.focusX - content.offsetLeft;
    const originY = viewport.scrollTop + state.focusY - content.offsetTop;
    content.style.transformOrigin = `${originX}px ${originY}px`;
    content.style.transform = `scale(${state.ratio})`;
  };

  const start = (event: TouchEvent) => {
    if (event.touches.length !== 2) return;
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    state = {
      startDistance: distance(event.touches) || 1,
      focusX: (event.touches[0].clientX + event.touches[1].clientX) / 2 - rect.left,
      focusY: (event.touches[0].clientY + event.touches[1].clientY) / 2 - rect.top,
      ratio: 1,
    };
    content.dataset.pinching = "true";
    onStart?.();
  };

  const move = (event: TouchEvent) => {
    if (!state || event.touches.length !== 2) return;
    event.preventDefault();
    state.ratio = clampRatio(getScale(), distance(event.touches) / state.startDistance);
    if (!frame) frame = requestAnimationFrame(apply);
  };

  const end = (event: TouchEvent) => {
    if (!state || event.touches.length >= 2) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const finished = state;
    state = null;
    content.style.transform = "";
    content.style.transformOrigin = "";
    delete content.dataset.pinching;
    if (Math.abs(finished.ratio - 1) > 0.01) commit(finished.ratio, { x: finished.focusX, y: finished.focusY });
  };

  viewport.addEventListener("touchstart", start, { passive: false });
  viewport.addEventListener("touchmove", move, { passive: false });
  viewport.addEventListener("touchend", end);
  viewport.addEventListener("touchcancel", end);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    viewport.removeEventListener("touchstart", start);
    viewport.removeEventListener("touchmove", move);
    viewport.removeEventListener("touchend", end);
    viewport.removeEventListener("touchcancel", end);
  };
}
