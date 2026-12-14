import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { isInFloatingLayer, useAnchoredPlacement, type ViewportRect } from "../../notes/ui/floatingPosition";
import { useTranslation } from "../../../i18n";
import { GoogleTranslatePanel } from "./GoogleTranslatePanel";

interface TranslatePopoverProps {
  text: string;
  rect: ViewportRect;
  sourceLanguage?: string | null;
  targetLanguage: string;
  onClose: () => void;
}

/** Google Translate for a selection, floating next to it (PDF, EPUB, web articles). */
export function TranslatePopover({ text, rect, sourceLanguage, targetLanguage, onClose }: TranslatePopoverProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);

  const placement = useAnchoredPlacement(ref, rect);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (ref.current?.contains(event.target as Node) || isInFloatingLayer(event.target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={t("learning:google.title")}
      className="fixed z-[70] flex w-[22rem] flex-col rounded-lg border border-border-strong bg-surface text-foreground shadow-2xl"
      style={placement}
    >
      <header className="flex items-center justify-between border-b border-border px-3 py-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t("learning:google.title")}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("learning:actions.close")}
          className="grid h-6 w-6 place-items-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
        >
          <X size={14} />
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto px-3 py-2.5">
        <GoogleTranslatePanel text={text} sourceLanguage={sourceLanguage} targetLanguage={targetLanguage} editable hideTitle />
      </div>
    </div>,
    document.body,
  );
}
