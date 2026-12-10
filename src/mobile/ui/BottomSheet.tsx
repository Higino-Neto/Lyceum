import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useLayer } from "../navigation/layers";

export interface BottomSheetProps {
  open: boolean;
  onClose(): void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Snap heights as fractions of the viewport; the first one is used on open. "auto" hugs the content. */
  snap?: "auto" | "half" | "full";
  /** Keeps the page behind interactive (no backdrop). */
  modeless?: boolean;
  closeLabel?: string;
  labelledBy?: string;
  testId?: string;
}

/**
 * Draggable bottom sheet. Dragging moves the panel with a CSS transform set
 * directly on the element (no React render per frame); releasing past a
 * threshold or flicking down closes it. The Android back button closes the
 * top sheet first (see navigation/layers).
 */
export function BottomSheet({ open, onClose, title, children, footer, snap = "auto", modeless = false, closeLabel = "Close", labelledBy, testId }: BottomSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; lastY: number; lastTime: number; velocity: number; offset: number } | null>(null);
  useLayer(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!open) return null;

  const start = (event: React.PointerEvent) => {
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    drag.current = { startY: event.clientY, lastY: event.clientY, lastTime: performance.now(), velocity: 0, offset: 0 };
    if (panelRef.current) panelRef.current.style.transition = "none";
  };
  const move = (event: React.PointerEvent) => {
    const state = drag.current;
    if (!state || !panelRef.current) return;
    const now = performance.now();
    state.velocity = (event.clientY - state.lastY) / Math.max(1, now - state.lastTime);
    state.lastY = event.clientY;
    state.lastTime = now;
    state.offset = Math.max(0, event.clientY - state.startY);
    panelRef.current.style.transform = `translate3d(0, ${state.offset}px, 0)`;
  };
  const end = () => {
    const state = drag.current;
    drag.current = null;
    const panel = panelRef.current;
    if (!state || !panel) return;
    const shouldClose = state.offset > Math.min(160, panel.offsetHeight * 0.3) || state.velocity > 0.8;
    panel.style.transition = "transform 200ms cubic-bezier(.2,.8,.2,1)";
    if (shouldClose) {
      panel.style.transform = "translate3d(0, 100%, 0)";
      window.setTimeout(onClose, 160);
    } else {
      panel.style.transform = "";
    }
  };
  const height = snap === "full" ? "calc(100dvh - max(24px, env(safe-area-inset-top)))" : snap === "half" ? "60dvh" : undefined;

  return (
    <>
      {!modeless && <div className="m-backdrop" onClick={onClose} aria-hidden="true" />}
      <div
        ref={panelRef}
        className="m-sheet"
        role="dialog"
        aria-modal={!modeless}
        aria-labelledby={labelledBy}
        data-testid={testId}
        style={height ? { height } : undefined}
      >
        <div className="m-sheet-handle" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
        {title !== undefined && (
          <div className="m-sheet-head" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
            <div className="m-subtitle min-w-0 flex-1" id={labelledBy}>{title}</div>
            <button type="button" className="m-icon-btn" onClick={onClose} aria-label={closeLabel} onPointerDown={(event) => event.stopPropagation()}>
              <X size={20} />
            </button>
          </div>
        )}
        <div className="m-sheet-body min-h-0 flex-1">{children}</div>
        {footer && <div className="m-sheet-footer">{footer}</div>}
      </div>
    </>
  );
}
