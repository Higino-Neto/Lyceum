import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookA, Copy } from "lucide-react";
import { placeNear, type ViewportRect } from "../../../../../features/notes/ui/floatingPosition";
import { useTranslation } from "../../../../../i18n";

interface LiveSelectionBarProps {
  rect: ViewportRect;
  onLookUp: () => void;
  onCopy: () => void;
}

/** Small actions over a selection in a live page: look it up or copy it. */
export function LiveSelectionBar({ rect, onLookUp, onCopy }: LiveSelectionBarProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setPosition(placeNear(rect, { width: element.offsetWidth, height: element.offsetHeight }));
  }, [rect]);

  const button = "flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-surface-muted";
  return createPortal(
    <div
      ref={ref}
      role="toolbar"
      onMouseDown={(event) => event.preventDefault()}
      className="fixed z-[60] flex items-center gap-0.5 rounded-lg border border-border-strong bg-overlay p-1 text-xs text-foreground shadow-xl backdrop-blur"
      style={position ? { left: position.left, top: position.top } : { left: -9999, top: -9999 }}
    >
      <button type="button" className={button} onClick={onLookUp}>
        <BookA size={14} className="text-primary" />
        {t("tabs:web.live.lookUp")}
      </button>
      <button type="button" className={button} onClick={onCopy} title={t("tabs:web.live.copy")} aria-label={t("tabs:web.live.copy")}>
        <Copy size={14} />
      </button>
    </div>,
    document.body,
  );
}
