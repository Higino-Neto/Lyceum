import { Copy, Highlighter, Share2, X } from "lucide-react";
import toast from "react-hot-toast";
import { useTranslation } from "../i18n";
import { ReaderControls, hasNativeReaderControls } from "./readerControls";

const COLORS = ["#facc15", "#4ade80", "#60a5fa", "#f472b6"];

interface PdfSelectionBarProps {
  text: string;
  /** Saved highlights the selection touches: they can be removed from here. */
  highlights: string[];
  onHighlight?: (color: string) => void;
  onRemove: (ids: string[]) => void;
  onClose: () => void;
}

/** Actions for the selected text, docked so it never covers or follows the selection. */
export function PdfSelectionBar({ text, highlights, onHighlight, onRemove, onClose }: PdfSelectionBarProps) {
  const { t } = useTranslation();
  const button = "grid h-12 w-11 shrink-0 place-items-center rounded-full text-foreground active:bg-surface-muted";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("common:actions.copied"));
      onClose();
    } catch {
      toast.error(t("mobile:pdf.copyFailed"));
    }
  };
  return (
    <div
      role="toolbar"
      aria-label={t("mobile:pdf.selectionActions")}
      onClick={(event) => event.stopPropagation()}
      className="absolute bottom-[calc(16px+env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center rounded-full border border-border-strong bg-overlay px-1.5 shadow-xl shadow-shadow"
    >
      <button type="button" className={button} onClick={() => void copy()} aria-label={t("common:actions.copy")}><Copy size={19} /></button>
      {hasNativeReaderControls() && (
        <button type="button" className={button} onClick={() => void ReaderControls.shareText({ text }).catch(() => undefined)} aria-label={t("mobile:pdf.shareSelection")}><Share2 size={19} /></button>
      )}
      {onHighlight && (
        <span className="mx-1 flex items-center border-x border-border px-1">
          {COLORS.map((color) => (
            <button key={color} type="button" className="grid h-12 w-9 place-items-center" onClick={() => onHighlight(color)} aria-label={t("mobile:pdf.highlightSelection")}>
              <span className="h-6 w-6 rounded-full border border-border-strong" style={{ backgroundColor: color }} />
            </button>
          ))}
          {highlights.length > 0 && (
            <button type="button" className={`${button} relative text-destructive`} onClick={() => onRemove(highlights)} aria-label={t("mobile:pdf.removeHighlight")}>
              <Highlighter size={19} />
              <span className="absolute h-0.5 w-6 -rotate-45 rounded bg-current" aria-hidden />
            </button>
          )}
        </span>
      )}
      <button type="button" className={button} onClick={onClose} aria-label={t("common:actions.close")}><X size={19} /></button>
    </div>
  );
}
