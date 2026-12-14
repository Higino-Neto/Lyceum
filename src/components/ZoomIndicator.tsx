import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ZoomIn } from "lucide-react";
import { useTranslation } from "../i18n";

const VISIBLE_MS = 1600;

/**
 * Shows the interface zoom (e.g. "110%") at the bottom of the window for a
 * moment whenever it changes (Ctrl + / Ctrl − / Ctrl 0), so the reader knows
 * how far the layout is scaled. Clicking it goes back to 100%.
 */
export default function ZoomIndicator() {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const [percent, setPercent] = useState<number | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = window.api?.onZoomFactorChanged?.((factor: number) => {
      setPercent(Math.round(factor * 100));
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setPercent(null), VISIBLE_MS);
    });
    return () => {
      unsubscribe?.();
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  return createPortal(
    <AnimatePresence>
      {percent !== null && (
        <motion.button
          key="zoom-indicator"
          type="button"
          onClick={() => void window.api?.zoomReset?.()}
          title={t("common:zoom.reset")}
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-[200] flex -translate-x-1/2 items-center gap-2 rounded-full border border-border-strong bg-overlay px-3.5 py-1.5 text-sm font-medium tabular-nums text-foreground shadow-xl backdrop-blur"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, x: "-50%" }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, x: "-50%" }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, x: "-50%" }}
          transition={{ duration: reduceMotion ? 0 : 0.16 }}
        >
          <ZoomIn size={14} className="text-foreground-muted" />
          {t("common:zoom.value", { percent })}
        </motion.button>
      )}
    </AnimatePresence>,
    document.body,
  );
}
