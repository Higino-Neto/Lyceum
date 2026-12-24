import { useEffect, useRef, type ReactNode } from "react";
import { AlignJustify, AlignLeft, BookOpen, BookText, Minus, Plus, RotateCcw } from "lucide-react";
import { Tip } from "../../../../components/ui/Tip";
import {
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  PAGE_ALIGNMENTS,
  PAGE_FONTS,
  PAGE_MARGINS,
  PAGE_PAPERS,
  PAGE_SPACINGS,
  PAPER_COLORS,
  DEFAULT_PAGE_LOOK,
  stepFontSize,
  type PageFont,
  type PageLook,
  type PageMargin,
  type PageSpacing,
} from "../../../../core/page-reader/look";
import { useTranslation } from "../../../../i18n";

const FONT_STACKS: Record<PageFont, string> = {
  book: "inherit",
  serif: "Georgia, 'Times New Roman', serif",
  literata: "Literata, Georgia, serif",
  sans: "'Segoe UI', Tahoma, Verdana, sans-serif",
  atkinson: "'Atkinson Hyperlegible', Verdana, sans-serif",
  dyslexic: "OpenDyslexic, 'Comic Sans MS', sans-serif",
};

/** A small sheet with its block of text. */
function MarginIcon({ margin }: { margin: PageMargin }) {
  const inset = { narrow: 1.5, normal: 3, wide: 4.75 }[margin];
  return (
    <svg viewBox="0 0 16 18" width="16" height="18" aria-hidden="true">
      <rect x="0.6" y="0.6" width="14.8" height="16.8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
      {[5, 7.7, 10.4, 13].map((y) => <path key={y} d={`M${inset + 0.6} ${y}H${15.4 - inset}`} stroke="currentColor" strokeWidth="1.2" />)}
    </svg>
  );
}

function SpacingIcon({ spacing }: { spacing: Exclude<PageSpacing, "book"> }) {
  const gap = { compact: 3, relaxed: 4.5, loose: 6 }[spacing];
  return (
    <svg viewBox="0 0 16 18" width="16" height="18" aria-hidden="true">
      {[-1, 0, 1].map((line) => <path key={line} d={`M1.5 ${9 + line * gap}H14.5`} stroke="currentColor" strokeWidth="1.5" />)}
    </svg>
  );
}

function Choice({ label, selected, onSelect, children }: { label: string; selected: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <Tip content={label}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={label}
        onClick={onSelect}
        className={`flex h-8 flex-1 items-center justify-center rounded transition-colors ${
          selected ? "bg-surface-muted text-primary" : "text-foreground-muted hover:bg-surface-muted/60 hover:text-foreground"
        }`}
      >
        {children}
      </button>
    </Tip>
  );
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5 rounded-md border border-border p-0.5">
      {children}
    </div>
  );
}

interface LookPanelProps {
  look: PageLook;
  /** A comic: there is no text to set. */
  pictures: boolean;
  left: number;
  top: number;
  onChange: (change: Partial<PageLook>) => void;
  onUsualReader: () => void;
  onClose: () => void;
}

/** What can be changed on the paper. Every choice shows on the page at once. */
export default function LookPanel({ look, pictures, left, top, onChange, onUsualReader, onClose }: LookPanelProps) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    // The page is a frame: a click on it only shows here as the loss of focus.
    // Not into view: a panel taller than the window would push the bar out of it.
    panel.current?.focus({ preventScroll: true });
    const onBlur = () => close.current();
    const onPointerDown = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) close.current();
    };
    const onKeyDown = (event: KeyboardEvent) => event.key === "Escape" && close.current();
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const iconButton = "flex h-9 w-9 items-center justify-center rounded text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35";

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={t("pdf:look.title")}
      tabIndex={-1}
      className="absolute z-40 w-64 space-y-2.5 overflow-y-auto rounded-lg border border-border-strong bg-surface p-3 shadow-2xl"
      style={{ left, top, maxHeight: `calc(100% - ${top + 8}px)`, outline: "none" }}
    >
      {!pictures && (
        <>
          <div role="group" aria-label={t("pdf:look.size")} className="flex items-center justify-between rounded-md border border-border p-0.5">
            <Tip content={t("pdf:look.smaller")}>
              <button type="button" aria-label={t("pdf:look.smaller")} disabled={look.fontSize <= MIN_FONT_SIZE} onClick={() => onChange({ fontSize: stepFontSize(look.fontSize, -1) })} className={iconButton}>
                <Minus size={16} />
              </button>
            </Tip>
            <output className="flex items-baseline gap-1.5 text-foreground" aria-live="polite">
              <span className="font-serif text-lg leading-none">A</span>
              <span className="text-xs tabular-nums text-foreground-muted">{look.fontSize}</span>
            </output>
            <Tip content={t("pdf:look.larger")}>
              <button type="button" aria-label={t("pdf:look.larger")} disabled={look.fontSize >= MAX_FONT_SIZE} onClick={() => onChange({ fontSize: stepFontSize(look.fontSize, 1) })} className={iconButton}>
                <Plus size={16} />
              </button>
            </Tip>
          </div>

          <div role="radiogroup" aria-label={t("pdf:look.font")} className="grid grid-cols-2 gap-1">
            {PAGE_FONTS.map((font) => (
              <button
                key={font}
                type="button"
                role="radio"
                aria-checked={look.font === font}
                onClick={() => onChange({ font })}
                style={{ fontFamily: FONT_STACKS[font] }}
                className={`h-8 truncate rounded px-2 text-left text-[13px] transition-colors ${
                  look.font === font ? "bg-surface-muted text-primary" : "text-foreground hover:bg-surface-muted/60"
                }`}
              >
                {t(`pdf:look.fonts.${font}`)}
              </button>
            ))}
          </div>

          <Choices label={t("pdf:look.margin")}>
            {PAGE_MARGINS.map((margin) => (
              <Choice key={margin} label={`${t("pdf:look.margin")}: ${t(`pdf:look.margins.${margin}`)}`} selected={look.margin === margin} onSelect={() => onChange({ margin })}>
                <MarginIcon margin={margin} />
              </Choice>
            ))}
          </Choices>

          <Choices label={t("pdf:look.spacing")}>
            {PAGE_SPACINGS.map((spacing) => (
              <Choice key={spacing} label={`${t("pdf:look.spacing")}: ${t(`pdf:look.spacings.${spacing}`)}`} selected={look.spacing === spacing} onSelect={() => onChange({ spacing })}>
                {spacing === "book" ? <BookOpen size={16} /> : <SpacingIcon spacing={spacing} />}
              </Choice>
            ))}
          </Choices>

          <Choices label={t("pdf:look.alignment")}>
            {PAGE_ALIGNMENTS.map((alignment) => (
              <Choice key={alignment} label={`${t("pdf:look.alignment")}: ${t(`pdf:look.alignments.${alignment}`)}`} selected={look.alignment === alignment} onSelect={() => onChange({ alignment })}>
                {alignment === "book" ? <BookOpen size={16} /> : alignment === "justify" ? <AlignJustify size={16} /> : <AlignLeft size={16} />}
              </Choice>
            ))}
          </Choices>
        </>
      )}

      <div className="flex items-center justify-between">
        <div role="radiogroup" aria-label={t("pdf:look.paper")} className="flex items-center gap-2">
          {PAGE_PAPERS.map((paper) => (
            <Tip key={paper} content={t(`pdf:look.papers.${paper}`)}>
              <button
                type="button"
                role="radio"
                aria-checked={look.paper === paper}
                aria-label={t(`pdf:look.papers.${paper}`)}
                onClick={() => onChange({ paper })}
                className={`flex h-8 w-8 items-center justify-center rounded-full border text-[13px] ${look.paper === paper ? "border-primary ring-2 ring-primary/40" : "border-border-strong"}`}
                style={{ background: PAPER_COLORS[paper].paper, color: PAPER_COLORS[paper].ink }}
              >
                A
              </button>
            </Tip>
          ))}
        </div>
        <div className="flex items-center">
          <Tip content={t("pdf:look.reset")}>
            <button type="button" aria-label={t("pdf:look.reset")} onClick={() => onChange(DEFAULT_PAGE_LOOK)} className={iconButton}>
              <RotateCcw size={15} />
            </button>
          </Tip>
          <Tip content={t("pdf:look.usual")}>
            <button type="button" aria-label={t("pdf:look.usual")} onClick={onUsualReader} className={iconButton}>
              <BookText size={15} />
            </button>
          </Tip>
        </div>
      </div>
    </div>
  );
}
