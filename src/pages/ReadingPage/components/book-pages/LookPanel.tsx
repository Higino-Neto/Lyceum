import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  FileText,
  AlignJustify, AlignLeft, BookOpen, BookText, Check, Maximize, Minus, MoveHorizontal, Plus, RectangleVertical,
  RotateCcw, RotateCw, Star, X,
} from "lucide-react";
import { ColorPicker } from "../../../../components/ui/ColorPicker";
import { NumberField } from "../../../../components/ui/NumberField";
import { Tip } from "../../../../components/ui/Tip";
import {
  DEFAULT_PAGE_LOOK,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MAX_MARGIN,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  MIN_MARGIN,
  PAGE_ALIGNMENTS,
  PAGE_FONTS,
  PAGE_PAPERS,
  paperColors,
  sameLook,
  stepFontSize,
  type PageFont,
  type PageLook,
  type PagePaper,
} from "../../../../core/page-reader/look";
import { useTranslation } from "../../../../i18n";
import { ToolbarButton } from "../browser/ToolbarButton";
import { ReaderSidePanel } from "../pdf-reader/ReaderSidePanel";
import type { ViewerAction, ViewerBarState } from "../pdf-reader/pdfBridgeProtocol";
import { loadProfiles, saveProfiles, type LookProfiles } from "./pageReaderStorage";

const FONT_STACKS: Record<PageFont, string> = {
  book: "inherit",
  serif: "Georgia, 'Times New Roman', serif",
  literata: "Literata, Georgia, serif",
  sans: "'Segoe UI', Tahoma, Verdana, sans-serif",
  atkinson: "'Atkinson Hyperlegible', Verdana, sans-serif",
  dyslexic: "OpenDyslexic, 'Comic Sans MS', sans-serif",
};
/** Shown on the slider while the lines are as the book has them. */
const USUAL_LINE_HEIGHT = 1.4;
/** A slider sets the pages again once it rests this long. */
const SLIDE_DELAY_MS = 140;

/** What can be changed in a book whose text is set by Lyceum. */
export interface TextLook {
  look: PageLook;
  /** A comic: there is no text to set. */
  pictures: boolean;
  /** The pages are being set in the new look. */
  changing?: boolean;
  onChange: (change: Partial<PageLook>) => void;
  /** Back to the default look. */
  onReset: () => void;
  onUsualReader: () => void;
}

/** What can be changed in a PDF, whose pages are already set. */
export interface PdfLook {
  paper: PagePaper;
  onPaper: (paper: PagePaper) => void;
  /** The colour the pages have, when it is not white. */
  filePaper: PagePaper | null;
  keepsPrinted: boolean;
  onFilePaper: () => void;
  isDefault: boolean;
  onMakeDefault: () => void;
}

interface LookPanelProps {
  text?: TextLook;
  pdf?: PdfLook;
  bar: ViewerBarState | null;
  /** Pages to the edges of the window. */
  borderless: { active: boolean; onChange: (active: boolean) => void };
  onAction: (action: ViewerAction) => void;
  onClose: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5 border-b border-border px-4 py-3.5 last:border-b-0">
      <h3 className="text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">{title}</h3>
      {children}
    </section>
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

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  shown: string;
  /** The value is the book's own, not the slider's. */
  automatic?: boolean;
  onChange: (value: number) => void;
  /** Back to the usual value; absent when it is the one in use. */
  onReset?: () => void;
}

function Slider({ label, value, min, max, step, shown, automatic = false, onChange, onReset }: SliderProps) {
  const { t } = useTranslation();
  const [moving, setMoving] = useState<number | null>(null);
  const timer = useRef(0);
  useEffect(() => setMoving(null), [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="flex h-8 items-center gap-2.5">
      <span className="w-20 flex-shrink-0 truncate text-[13px] text-foreground-muted">{label}</span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={shown}
        min={min}
        max={max}
        step={step}
        value={moving ?? value}
        onChange={(event) => {
          const next = Number(event.target.value);
          setMoving(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => onChange(next), SLIDE_DELAY_MS);
        }}
        className={`h-1 min-w-0 flex-1 cursor-pointer accent-primary ${automatic && moving === null ? "opacity-40" : ""}`}
      />
      <NumberField
        bare
        label={label}
        min={min}
        max={max}
        step={step}
        value={moving ?? value}
        placeholder={automatic && moving === null ? shown : undefined}
        onChange={onChange}
      />
      <ToolbarButton label={t("pdf:look.back", { name: label })} disabled={!onReset} onClick={() => onReset?.()}><RotateCcw size={14} /></ToolbarButton>
    </div>
  );
}

function PaperChoice({ paper, onChange, file }: {
  paper: PagePaper;
  onChange: (paper: PagePaper) => void;
  file?: { paper: PagePaper; selected: boolean; onSelect: () => void };
}) {
  const { t } = useTranslation();
  const own = paper.startsWith("#") && !file?.selected;
  const ring = (selected: boolean) => (selected ? "border-primary ring-2 ring-primary/40" : "border-border-strong");
  return (
    <div role="radiogroup" aria-label={t("pdf:look.paper")} className="flex items-center justify-between">
      {file && (
        <Tip content={t("pdf:look.papers.file")}>
          <button
            type="button"
            role="radio"
            aria-checked={file.selected}
            aria-label={t("pdf:look.papers.file")}
            onClick={file.onSelect}
            className={`flex h-8 w-8 items-center justify-center rounded-full border ${ring(file.selected)}`}
            style={{ background: file.paper, color: paperColors(file.paper).ink }}
          >
            <FileText size={14} />
          </button>
        </Tip>
      )}
      {PAGE_PAPERS.map((name) => (
        <Tip key={name} content={t(`pdf:look.papers.${name}`)}>
          <button
            type="button"
            role="radio"
            aria-checked={paper === name && !file?.selected}
            aria-label={t(`pdf:look.papers.${name}`)}
            onClick={() => onChange(name)}
            className={`flex h-8 w-8 items-center justify-center rounded-full border text-[13px] ${ring(paper === name && !file?.selected)}`}
            style={{ background: paperColors(name).paper, color: paperColors(name).ink }}
          >
            A
          </button>
        </Tip>
      ))}
      <Tip content={t("pdf:look.papers.own")}>
        <span className="flex">
          <ColorPicker label={t("pdf:look.papers.own")} value={own ? paper : "#e8e0d0"} onChange={(color) => onChange(color as PagePaper)}>
            {(trigger) => (
              <button
                type="button"
                {...trigger}
                aria-label={t("pdf:look.papers.own")}
                className={`flex h-8 w-8 items-center justify-center rounded-full border ${ring(own)}`}
                style={own ? { background: paper, color: paperColors(paper).ink } : undefined}
              >
                {own ? <span className="text-[13px]">A</span> : <Plus size={14} className="text-foreground-muted" />}
              </button>
            )}
          </ColorPicker>
        </span>
      </Tip>
    </div>
  );
}

function ProfileCard({ name, look, selected, isDefault, onApply, onDefault, onRemove }: {
  name: string;
  look: PageLook;
  selected: boolean;
  isDefault: boolean;
  onApply: () => void;
  onDefault: () => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const { paper, ink } = paperColors(look.paper);
  const corner = "absolute top-1 flex h-5 w-5 items-center justify-center rounded-full transition-opacity";
  return (
    <div className="group relative w-[84px] flex-shrink-0">
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onApply}
        className="block w-full text-left"
      >
        <span
          className={`flex h-14 items-center justify-center rounded-md border ${selected ? "border-primary ring-2 ring-primary/40" : "border-border-strong"}`}
          style={{ background: paper, color: ink, fontFamily: FONT_STACKS[look.font], fontSize: Math.min(26, look.fontSize + 6) }}
        >
          Aa
        </span>
        <span className={`mt-1 block truncate text-center text-[11px] ${selected ? "text-foreground" : "text-foreground-muted"}`}>{name}</span>
      </button>
      <button
        type="button"
        onClick={onDefault}
        aria-pressed={isDefault}
        aria-label={`${t("pdf:look.makeDefault")}: ${name}`}
        title={isDefault ? t("pdf:look.isDefault") : t("pdf:look.makeDefault")}
        className={`${corner} left-1 ${isDefault ? "" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100"}`}
        style={{ color: ink }}
      >
        <Star size={12} fill={isDefault ? "currentColor" : "none"} />
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${t("pdf:look.removeProfile")}: ${name}`}
          title={t("pdf:look.removeProfile")}
          className={`${corner} right-1 opacity-0 focus-visible:opacity-100 group-hover:opacity-100`}
          style={{ color: ink }}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

function Profiles({ look, onApply }: { look: PageLook; onApply: (look: PageLook) => void }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(loadProfiles);
  const [name, setName] = useState<string | null>(null);
  const update = (next: LookProfiles) => {
    setSaved(next);
    saveProfiles(next);
  };
  const add = () => {
    const title = name?.trim();
    if (title) {
      update({ ...saved, profiles: [...saved.profiles, { id: crypto.randomUUID(), name: title, look }] });
    }
    setName(null);
  };
  const known = [DEFAULT_PAGE_LOOK, ...saved.profiles.map((profile) => profile.look)].some((item) => sameLook(item, look));

  return (
    <Section title={t("pdf:look.profiles")}>
      <div role="radiogroup" aria-label={t("pdf:look.profiles")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 pt-0.5">
        <ProfileCard
          name={t("pdf:look.fonts.book")}
          look={DEFAULT_PAGE_LOOK}
          selected={sameLook(DEFAULT_PAGE_LOOK, look)}
          isDefault={saved.defaultId === null}
          onApply={() => onApply(DEFAULT_PAGE_LOOK)}
          onDefault={() => update({ ...saved, defaultId: null })}
        />
        {saved.profiles.map((profile) => (
          <ProfileCard
            key={profile.id}
            name={profile.name}
            look={profile.look}
            selected={sameLook(profile.look, look)}
            isDefault={saved.defaultId === profile.id}
            onApply={() => onApply(profile.look)}
            onDefault={() => update({ ...saved, defaultId: saved.defaultId === profile.id ? null : profile.id })}
            onRemove={() => update({
              profiles: saved.profiles.filter(({ id }) => id !== profile.id),
              defaultId: saved.defaultId === profile.id ? null : saved.defaultId,
            })}
          />
        ))}
        {!known && name === null && (
          <button
            type="button"
            onClick={() => setName("")}
            className="flex h-14 w-[84px] flex-shrink-0 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border-strong text-[11px] text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <Plus size={15} />
            {t("common:actions.save")}
          </button>
        )}
      </div>
      {name !== null && (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <input
            autoFocus
            value={name}
            maxLength={40}
            aria-label={t("pdf:look.profileName")}
            placeholder={t("pdf:look.profileName")}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              setName(null);
            }}
            className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[13px] text-foreground placeholder:text-foreground-subtle"
          />
          <button type="submit" disabled={!name.trim()} aria-label={t("common:actions.save")} title={t("common:actions.save")} className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-40">
            <Check size={15} />
          </button>
        </form>
      )}
    </Section>
  );
}

function TextSections({ look, onChange }: Pick<TextLook, "look" | "onChange">) {
  const { t } = useTranslation();
  const iconButton = "flex h-8 w-9 items-center justify-center rounded text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35";
  return (
    <>
      <Section title={t("pdf:look.letters")}>
        <div role="group" aria-label={t("pdf:look.size")} className="flex items-center justify-between rounded-md border border-border p-0.5">
          <button type="button" title={t("pdf:look.smaller")} aria-label={t("pdf:look.smaller")} disabled={look.fontSize <= MIN_FONT_SIZE} onClick={() => onChange({ fontSize: stepFontSize(look.fontSize, -1) })} className={iconButton}>
            <Minus size={16} />
          </button>
          <span className="flex items-center gap-0.5 text-foreground">
            <span aria-hidden="true" className="font-serif text-lg leading-none">A</span>
            <NumberField
              bare
              label={t("pdf:look.size")}
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              value={look.fontSize}
              onStep={(direction) => stepFontSize(look.fontSize, direction)}
              onChange={(fontSize) => onChange({ fontSize })}
            />
          </span>
          <button type="button" title={t("pdf:look.larger")} aria-label={t("pdf:look.larger")} disabled={look.fontSize >= MAX_FONT_SIZE} onClick={() => onChange({ fontSize: stepFontSize(look.fontSize, 1) })} className={iconButton}>
            <Plus size={16} />
          </button>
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
              className={`h-9 truncate rounded-md border px-2.5 text-left text-[13px] transition-colors ${
                look.font === font ? "border-primary bg-primary-muted text-primary" : "border-border text-foreground hover:bg-surface-muted/60"
              }`}
            >
              {t(`pdf:look.fonts.${font}`)}
            </button>
          ))}
        </div>
      </Section>

      <Section title={t("pdf:look.space")}>
        <Slider
          label={t("pdf:look.spacing")}
          min={MIN_LINE_HEIGHT}
          max={MAX_LINE_HEIGHT}
          step={0.05}
          value={look.lineHeight ?? USUAL_LINE_HEIGHT}
          shown={look.lineHeight === null ? "–" : String(look.lineHeight)}
          automatic={look.lineHeight === null}
          onChange={(lineHeight) => onChange({ lineHeight })}
          onReset={look.lineHeight === null ? undefined : () => onChange({ lineHeight: null })}
        />
        <Slider
          label={t("pdf:look.margin")}
          min={MIN_MARGIN}
          max={MAX_MARGIN}
          step={2}
          value={look.margin}
          shown={String(look.margin)}
          onChange={(margin) => onChange({ margin })}
          onReset={look.margin === DEFAULT_PAGE_LOOK.margin ? undefined : () => onChange({ margin: DEFAULT_PAGE_LOOK.margin })}
        />
        <div role="radiogroup" aria-label={t("pdf:look.alignment")} className="flex items-center gap-0.5 rounded-md border border-border p-0.5">
          {PAGE_ALIGNMENTS.map((alignment) => (
            <Choice key={alignment} label={`${t("pdf:look.alignment")}: ${t(`pdf:look.alignments.${alignment}`)}`} selected={look.alignment === alignment} onSelect={() => onChange({ alignment })}>
              {alignment === "book" ? <BookOpen size={16} /> : alignment === "justify" ? <AlignJustify size={16} /> : <AlignLeft size={16} />}
            </Choice>
          ))}
        </div>
      </Section>
    </>
  );
}

/** How this book looks. Every choice shows on the page at once. */
export default function LookPanel({ text, pdf, bar, borderless, onAction, onClose }: LookPanelProps) {
  const { t } = useTranslation();
  return (
    <ReaderSidePanel
      title={t("pdf:look.title")}
      onClose={onClose}
      actions={text ? (
        <>
          <ToolbarButton label={t("pdf:look.usual")} onClick={text.onUsualReader}><BookText size={15} /></ToolbarButton>
          <ToolbarButton label={t("pdf:look.reset")} onClick={text.onReset}><RotateCcw size={15} /></ToolbarButton>
        </>
      ) : pdf && (
        <ToolbarButton label={pdf.isDefault ? t("pdf:look.isDefault") : t("pdf:look.makeDefault")} active={pdf.isDefault} onClick={pdf.onMakeDefault}>
          <Star size={15} fill={pdf.isDefault ? "currentColor" : "none"} />
        </ToolbarButton>
      )}
    >
      {text && !text.pictures && (
        <>
          <Profiles look={text.look} onApply={text.onChange} />
          <TextSections look={text.look} onChange={text.onChange} />
        </>
      )}
      <Section title={t("pdf:look.paper")}>
        {text
          ? <PaperChoice paper={text.look.paper} onChange={(paper) => text.onChange({ paper })} />
          : pdf && (
            <PaperChoice
              paper={pdf.paper}
              onChange={pdf.onPaper}
              file={pdf.filePaper ? { paper: pdf.filePaper, selected: pdf.keepsPrinted, onSelect: pdf.onFilePaper } : undefined}
            />
          )}
      </Section>
      <Section title={t("pdf:look.page")}>
        <div className="flex items-center gap-1">
          <ToolbarButton label={t("pdf:bar.fitWidth")} active={bar?.fit === "width"} onClick={() => onAction("fit-width")}><MoveHorizontal size={16} /></ToolbarButton>
          <ToolbarButton label={t("pdf:bar.fitPage")} active={bar?.fit === "page"} onClick={() => onAction("fit-page")}><RectangleVertical size={16} /></ToolbarButton>
          <ToolbarButton label={t("pdf:bar.spread")} active={bar?.spread} onClick={() => onAction("spread")}><BookOpen size={16} /></ToolbarButton>
          <ToolbarButton label={t("pdf:look.borderless")} active={borderless.active} onClick={() => borderless.onChange(!borderless.active)}><Maximize size={16} /></ToolbarButton>
          <ToolbarButton label={t("pdf:bar.rotate")} onClick={() => onAction("rotate")}><RotateCw size={16} /></ToolbarButton>
        </div>
      </Section>
    </ReaderSidePanel>
  );
}
