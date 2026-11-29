import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import { useTranslation } from "../../../../i18n";

interface ResizableColumnsProps {
  left: ReactNode;
  right: ReactNode;
  /** Which column keeps the width the user chose; the other takes the rest. */
  fixed: "left" | "right";
  /** Remembered width (px) of the fixed column, kept across sessions. */
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  /** Space always left for the flexible column. */
  minOther: number;
}

const KEYBOARD_STEP = 24;

/**
 * Two columns with a draggable divider. The chosen width is remembered and
 * becomes the default next time; double-click the divider to reset it.
 */
export function ResizableColumns({ left, right, fixed, storageKey, defaultWidth, minWidth, minOther }: ResizableColumnsProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [stored, setStored] = useLocalStorage<number>(storageKey, defaultWidth);
  const [resizing, setResizing] = useState(false);
  const containerWidth = containerRef.current?.clientWidth ?? 0;
  const maxWidth = containerWidth > 0 ? Math.max(minWidth, containerWidth - minOther) : Number.POSITIVE_INFINITY;
  const width = Math.round(Math.min(maxWidth, Math.max(minWidth, Number.isFinite(stored) ? stored : defaultWidth)));

  const clampAndStore = (next: number) => {
    const max = Math.max(minWidth, (containerRef.current?.clientWidth ?? next + minOther) - minOther);
    setStored(Math.round(Math.min(max, Math.max(minWidth, next))));
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return;
    setResizing(true);
    const move = (moveEvent: PointerEvent) => {
      clampAndStore(fixed === "left" ? moveEvent.clientX - box.left : box.right - moveEvent.clientX);
    };
    const stop = () => {
      setResizing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const grow = (event.key === "ArrowRight") === (fixed === "left");
    clampAndStore(width + (grow ? KEYBOARD_STEP : -KEYBOARD_STEP));
  };

  const fixedStyle = { flex: `0 0 ${width}px` };
  return (
    <div ref={containerRef} className="relative flex min-h-0 min-w-0 flex-1">
      <div className="relative min-h-0 min-w-0" style={fixed === "left" ? fixedStyle : { flex: "1 1 0%" }}>{left}</div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("notes:notebook.resize")}
        tabIndex={0}
        title={t("notes:notebook.resize")}
        onPointerDown={startResize}
        onDoubleClick={() => setStored(defaultWidth)}
        onKeyDown={onKey}
        className="group relative z-10 w-px flex-shrink-0 cursor-col-resize bg-border focus-visible:outline-none"
      >
        <span className={`absolute inset-y-0 -left-1 w-[9px] transition-colors group-hover:bg-primary-hover/30 group-focus-visible:bg-primary-hover/30 ${resizing ? "bg-primary-hover/30" : ""}`} />
      </div>
      <div className="relative min-h-0 min-w-0" style={fixed === "right" ? fixedStyle : { flex: "1 1 0%" }}>{right}</div>
      {/* Keeps reader iframes in the other pane from swallowing the drag. */}
      {resizing && <div className="fixed inset-0 z-50 cursor-col-resize" />}
    </div>
  );
}
