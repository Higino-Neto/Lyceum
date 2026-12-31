/** The options of a conversion, by output format. */
import { InfoHint } from "../../../components/ui/Tip";
import type { ConversionOutputFormat, ConversionOptions } from "../../../contexts/ConversionQueueContext";
import { useEngineFormats } from "../../../features/conversion/converterEngine";
import Select from "../../../components/ui/Select";
import { useTranslation } from "../../../i18n/useTranslation";
import { NumberOption, RangeOption, ToggleOption } from "./OptionControls";
import {
  PDF_LAYOUT_PRESETS,
  PDF_LAYOUT_PRESET_IDS,
  matchPdfLayoutPreset,
  type PdfLayoutPresetId,
} from "../pdfLayoutPresets";

function TextOptionsHiddenNote() {
  const { t } = useTranslation();
  return <p className="text-[11px] leading-snug text-foreground-subtle">{t("conversion:options.images.textOptionsHidden")}</p>;
}

export function FormatOptions({
  format,
  sourceFormat,
  options,
  onChange,
}: {
  format: ConversionOutputFormat;
  sourceFormat: string;
  options: ConversionOptions;
  onChange: (updates: Partial<ConversionOptions>) => void;
}) {
  const { t } = useTranslation();
  // Comic sources become one image per page: text layout settings are ignored by the exporters.
  const imageOnlySource = sourceFormat === "cbz";

  if (format === "pdf" && imageOnlySource) {
    return (
      <div className="space-y-4">
        <TextOptionsHiddenNote />
        <ToggleOption label={t("conversion:options.kindle.preserveMetadata")} checked={options.preserveMetadata} onChange={() => onChange({ preserveMetadata: !options.preserveMetadata })} />
      </div>
    );
  }

  if (format === "epub" && imageOnlySource) {
    return (
      <div className="space-y-4">
        <TextOptionsHiddenNote />
        <ToggleOption label={t("conversion:options.epub.generateIndex")} checked={options.generateIndex} onChange={() => onChange({ generateIndex: !options.generateIndex })} />
        <ToggleOption label={t("conversion:options.bookDetailsPage")} checked={options.bookDetailsPage === true} onChange={() => onChange({ bookDetailsPage: !options.bookDetailsPage })} />
        <ToggleOption label={t("conversion:options.typographicPunctuation")} checked={options.typographicPunctuation === true} onChange={() => onChange({ typographicPunctuation: !options.typographicPunctuation })} />
        <ToggleOption label={t("conversion:options.polishFiles")} checked={options.polishFiles === true} onChange={() => onChange({ polishFiles: !options.polishFiles })} />
      </div>
    );
  }

  if (format === "pdf" && sourceFormat === "docx") {
    // Word documents are printed with their own page setup (see docx-pdf.ts).
    return <p className="text-[11px] leading-snug text-foreground-subtle">{t("conversion:options.pdf.docxKeepsLayout")}</p>;
  }

  if (format === "pdf") {
    const activePreset = matchPdfLayoutPreset(options);
    return (
      <div className="space-y-4">
        <RangeOption label={t("conversion:options.pdf.fontSize")} value={options.pdfFontSizePt} min={7} max={24} step={0.5} suffix="pt" onChange={(value) => onChange({ pdfFontSizePt: value })} />
        <MarginSliders options={options} onChange={onChange} />
        <div className="grid grid-cols-2 gap-2">
          <NumberOption label={t("conversion:options.pdf.lineHeight")} value={options.pdfLineHeight} min={1} max={2.4} step={0.05} onChange={(value) => onChange({ pdfLineHeight: value })} />
          <NumberOption label={t("conversion:options.pdf.paragraphSpacing")} value={options.pdfParagraphSpacingEm} min={0} max={3} step={0.05} suffix="em" onChange={(value) => onChange({ pdfParagraphSpacingEm: value })} />
        </div>
        <div className="space-y-1.5">
          <span className="block text-xs text-foreground-muted">{t("conversion:options.pdf.presets.label")}</span>
          <Select
            value={activePreset ?? "custom"}
            onChange={(value) => {
              if (value in PDF_LAYOUT_PRESETS) onChange({ ...PDF_LAYOUT_PRESETS[value as PdfLayoutPresetId] });
            }}
            ariaLabel={t("conversion:options.pdf.presets.label")}
            className="h-9 w-full text-sm text-foreground"
            items={[
              ...PDF_LAYOUT_PRESET_IDS.map((id) => ({
                value: id,
                label: t(`conversion:options.pdf.presets.${id}.label`),
                description: t(`conversion:options.pdf.presets.${id}.hint`),
                meta: `${PDF_LAYOUT_PRESETS[id].pdfPageSize} · ${PDF_LAYOUT_PRESETS[id].pdfFontSizePt}pt`,
              })),
              ...(activePreset === null
                ? [{ value: "custom", label: t("conversion:options.pdf.presets.custom"), description: t("conversion:options.pdf.presets.customHint"), disabled: true }]
                : []),
            ]}
          />
        </div>
        <details className="group rounded-sm border border-border bg-background/50">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-medium text-foreground-muted hover:text-foreground">
            {t("conversion:options.pdf.adjust")}
            <span className="text-foreground-subtle transition-transform group-open:rotate-90">›</span>
          </summary>
          <div className="space-y-4 border-t border-border p-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="col-span-2 block space-y-1 text-xs text-foreground-muted">
                <span>{t("conversion:options.pdf.pageSize")}</span>
                <Select value={options.pdfPageSize} onChange={(value) => onChange({ pdfPageSize: value as ConversionOptions["pdfPageSize"] })} className="h-9 w-full text-sm" items={[{ value: "A4", label: "A4" }, { value: "A5", label: "A5" }, { value: "Letter", label: t("conversion:options.pdf.pageSizes.Letter") }, { value: "Legal", label: t("conversion:options.pdf.pageSizes.Legal") }]} />
              </label>
            </div>
            <details className="group/sides">
              <summary className="flex cursor-pointer list-none items-center gap-1 text-[11px] font-medium text-foreground-subtle hover:text-foreground">
                <span className="transition-transform group-open/sides:rotate-90">›</span>
                {t("conversion:options.pdf.advanced")}
              </summary>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <NumberOption label={t("conversion:options.pdf.marginTop")} value={options.pdfMarginTopMm} min={0} max={60} suffix="mm" onChange={(value) => onChange({ pdfMarginTopMm: value })} />
                <NumberOption label={t("conversion:options.pdf.marginBottom")} value={options.pdfMarginBottomMm} min={0} max={60} suffix="mm" onChange={(value) => onChange({ pdfMarginBottomMm: value })} />
                <NumberOption label={t("conversion:options.pdf.marginLeft")} value={options.pdfMarginLeftMm} min={0} max={60} suffix="mm" onChange={(value) => onChange({ pdfMarginLeftMm: value })} />
                <NumberOption label={t("conversion:options.pdf.marginRight")} value={options.pdfMarginRightMm} min={0} max={60} suffix="mm" onChange={(value) => onChange({ pdfMarginRightMm: value })} />
                <SelectorOption label={t("conversion:options.pdf.header")} value={options.pdfHeader ?? ""} placeholder="{title} — {section}" hint={t("conversion:options.pdf.runningHint")} onChange={(value) => onChange({ pdfHeader: value })} />
                <SelectorOption label={t("conversion:options.pdf.footer")} value={options.pdfFooter ?? ""} placeholder="{page} / {pages}" hint={t("conversion:options.pdf.runningHint")} onChange={(value) => onChange({ pdfFooter: value })} />
              </div>
            </details>
          </div>
        </details>
        <ToggleOption label={t("conversion:options.pdf.chapterPageBreaks")} checked={options.pdfChapterPageBreaks} onChange={() => onChange({ pdfChapterPageBreaks: !options.pdfChapterPageBreaks })} />
        <ToggleOption label={t("conversion:options.pdf.generateOutline")} checked={options.pdfGenerateOutline} onChange={() => onChange({ pdfGenerateOutline: !options.pdfGenerateOutline })} />
      </div>
    );
  }

  if (format === "epub") {
    return (
      <div className="space-y-4">
        <TextLookOptions options={options} onChange={onChange} />
        <div className="grid grid-cols-2 gap-2">
          <NumberOption label={t("conversion:options.epub.lineHeight")} value={options.epubLineHeight} min={1} max={2.2} step={0.05} onChange={(value) => onChange({ epubLineHeight: value })} />
          <NumberOption label={t("conversion:options.epub.paragraphSpacing")} value={options.epubParagraphSpacingEm} min={0} max={3} step={0.05} suffix="em" onChange={(value) => onChange({ epubParagraphSpacingEm: value })} />
        </div>
        <label className="block space-y-1 text-xs text-foreground-muted">
          <span>{t("conversion:options.epub.layout")}</span>
          <Select value={options.epubLayout} onChange={(value) => onChange({ epubLayout: value as ConversionOptions["epubLayout"] })} className="h-9 w-full text-sm" items={[{ value: "auto", label: t("conversion:options.epub.layouts.auto") }, { value: "fixed-layout", label: t("conversion:options.epub.layouts.fixed-layout") }, { value: "reflow", label: t("conversion:options.epub.layouts.reflow") }]} />
        </label>
        <ToggleOption label={t("conversion:options.epub.generateIndex")} checked={options.generateIndex} onChange={() => onChange({ generateIndex: !options.generateIndex })} />
        <ToggleOption label={t("conversion:options.bookDetailsPage")} checked={options.bookDetailsPage === true} onChange={() => onChange({ bookDetailsPage: !options.bookDetailsPage })} />
        <ToggleOption label={t("conversion:options.typographicPunctuation")} checked={options.typographicPunctuation === true} onChange={() => onChange({ typographicPunctuation: !options.typographicPunctuation })} />
        <ToggleOption label={t("conversion:options.polishFiles")} checked={options.polishFiles === true} onChange={() => onChange({ polishFiles: !options.polishFiles })} />
      </div>
    );
  }

  if (format === "azw3" || format === "kfx") {
    return (
      <div className="space-y-4">
        {!imageOnlySource && <TextLookOptions options={options} onChange={onChange} />}
        {sourceFormat === "pdf" && (
          <label className="block space-y-1 text-xs text-foreground-muted">
            <span>{t("conversion:options.kindle.pdfLayout")}</span>
            <Select value={options.epubLayout} onChange={(value) => onChange({ epubLayout: value as ConversionOptions["epubLayout"] })} className="h-9 w-full text-sm" items={[{ value: "auto", label: t("conversion:options.kindle.pdfLayouts.auto") }, { value: "reflow", label: t("conversion:options.kindle.pdfLayouts.reflow") }, { value: "fixed-layout", label: t("conversion:options.kindle.pdfLayouts.fixed-layout") }]} />
          </label>
        )}
        {format === "azw3" && !imageOnlySource && (
          <label className="block space-y-1 text-xs text-foreground-muted">
            <span>{t("conversion:options.kindle.fontSizes")}</span>
            <Select value={options.kindleFontSizes || "kindle"} onChange={(value) => onChange({ kindleFontSizes: value as ConversionOptions["kindleFontSizes"] })} className="h-9 w-full text-sm" items={[{ value: "kindle", label: t("conversion:options.kindle.fontSizeModes.kindle") }, { value: "original", label: t("conversion:options.kindle.fontSizeModes.original") }]} />
            <span className="block text-[11px] text-foreground-subtle">{t(`conversion:options.kindle.fontSizeHints.${options.kindleFontSizes === "original" ? "original" : "kindle"}`)}</span>
          </label>
        )}
        {format === "azw3" && (
          <label className="block space-y-1 text-xs text-foreground-muted">
            <span>{t("conversion:options.kindle.pageNumbers")}</span>
            <Select value={options.pageNumbers === "estimate" || options.pageNumbers === "off" ? options.pageNumbers : "auto"} onChange={(value) => onChange({ pageNumbers: value as ConversionOptions["pageNumbers"] })} className="h-9 w-full text-sm" items={[{ value: "auto", label: t("conversion:options.kindle.pageNumberModes.auto") }, { value: "estimate", label: t("conversion:options.kindle.pageNumberModes.estimate") }, { value: "off", label: t("conversion:options.kindle.pageNumberModes.off") }]} />
          </label>
        )}
        <label className="block space-y-1 text-xs text-foreground-muted">
          <span>{t("conversion:options.kindle.profile")}</span>
          <Select value={options.kindleProfile} onChange={(value) => onChange({ kindleProfile: value as ConversionOptions["kindleProfile"] })} className="h-9 w-full text-sm" items={[{ value: "legacy-paperwhite", label: t("conversion:options.kindle.profiles.legacy-paperwhite") }, { value: "kindle-compatible", label: t("conversion:options.kindle.profiles.kindle-compatible") }, { value: "modern-kindle", label: t("conversion:options.kindle.profiles.modern-kindle") }, { value: "scribe", label: t("conversion:options.kindle.profiles.scribe") }]} />
        </label>
        <ToggleOption label={t("conversion:options.kindle.preserveCover")} checked={options.preserveCover} onChange={() => onChange({ preserveCover: !options.preserveCover })} />
        <ToggleOption label={t("conversion:options.kindle.preserveMetadata")} checked={options.preserveMetadata} onChange={() => onChange({ preserveMetadata: !options.preserveMetadata })} />
        <ToggleOption label={t("conversion:options.kindle.generateIndex")} checked={options.generateIndex} onChange={() => onChange({ generateIndex: !options.generateIndex })} />
        <ToggleOption label={t("conversion:options.bookDetailsPage")} checked={options.bookDetailsPage === true} onChange={() => onChange({ bookDetailsPage: !options.bookDetailsPage })} />
        <ToggleOption label={t("conversion:options.typographicPunctuation")} checked={options.typographicPunctuation === true} onChange={() => onChange({ typographicPunctuation: !options.typographicPunctuation })} />
        <ToggleOption label={t("conversion:options.polishFiles")} checked={options.polishFiles === true} onChange={() => onChange({ polishFiles: !options.polishFiles })} />
      </div>
    );
  }

  if (format === "html") return <ToggleOption label={t("conversion:options.kindle.preserveMetadata")} checked={options.preserveMetadata} onChange={() => onChange({ preserveMetadata: !options.preserveMetadata })} />;
  if (format === "txt") return (
    <label className="block space-y-1 text-xs text-foreground-muted">
      <span>{t("conversion:options.txt.lineEnding")}</span>
      <Select value={options.txtLineEnding} onChange={(value) => onChange({ txtLineEnding: value as ConversionOptions["txtLineEnding"] })} className="h-9 w-full text-sm" items={[{ value: "crlf", label: t("conversion:options.txt.lineEndings.crlf") }, { value: "lf", label: t("conversion:options.txt.lineEndings.lf") }]} />
    </label>
  );
  return (
    <div className="space-y-2">
      <ToggleOption label={t("conversion:options.kindle.preserveCover")} checked={options.preserveCover} onChange={() => onChange({ preserveCover: !options.preserveCover })} />
      <ToggleOption label={t("conversion:options.kindle.preserveMetadata")} checked={options.preserveMetadata} onChange={() => onChange({ preserveMetadata: !options.preserveMetadata })} />
    </div>
  );
}

/** Size and setting of the text, over the book's own; the new converter applies them. */
function TextLookOptions({ options, onChange }: { options: ConversionOptions; onChange: (patch: Partial<ConversionOptions>) => void }) {
  const { t } = useTranslation();
  if (!useEngineFormats()) return null;
  return (
    <div className="grid grid-cols-2 gap-x-2 gap-y-4">
      <div className="col-span-full">
        <RangeOption label={t("conversion:options.look.size")} value={options.textSizePercent ?? 100} min={60} max={200} step={5} suffix="%" onChange={(value) => onChange({ textSizePercent: value })} />
      </div>
      <label className="block min-w-0 space-y-1 text-xs text-foreground-muted">
        <span>{t("conversion:options.look.paragraphs")}</span>
        <Select value={options.textParagraphs ?? "book"} onChange={(value) => onChange({ textParagraphs: value as ConversionOptions["textParagraphs"] })} className="h-9 w-full text-sm" items={[{ value: "book", label: t("conversion:options.look.asBook") }, { value: "indent", label: t("conversion:options.look.indent") }, { value: "space", label: t("conversion:options.look.space") }]} />
      </label>
      <label className="block min-w-0 space-y-1 text-xs text-foreground-muted">
        <span>{t("conversion:options.look.align")}</span>
        <Select value={options.textAlign ?? "book"} onChange={(value) => onChange({ textAlign: value as ConversionOptions["textAlign"] })} className="h-9 w-full text-sm" items={[{ value: "book", label: t("conversion:options.look.asBook") }, { value: "justify", label: t("conversion:options.look.justify") }, { value: "left", label: t("conversion:options.look.left") }]} />
      </label>
      <details className="group/marks col-span-full">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-[11px] font-medium text-foreground-subtle hover:text-foreground">
          <span className="transition-transform group-open/marks:rotate-90">›</span>
          {t("conversion:options.more")}
        </summary>
        <div className="mt-2 grid gap-2">
          <SelectorOption label={t("conversion:options.look.tocSelector")} value={options.tocSelector ?? ""} placeholder="h1, h2" onChange={(value) => onChange({ tocSelector: value })} />
          <SelectorOption label={t("conversion:options.look.breakSelector")} value={options.chapterBreakSelector ?? ""} placeholder="h1" onChange={(value) => onChange({ chapterBreakSelector: value })} />
        </div>
      </details>
    </div>
  );
}

/** A CSS selector typed by hand. */
function SelectorOption({ label, value, placeholder, hint, onChange }: { label: string; value: string; placeholder: string; hint?: string; onChange: (value: string) => void }) {
  return (
    <label className="col-span-full block space-y-1 text-xs text-foreground-muted">
      <span className="flex items-center gap-1">{label}{hint && <InfoHint text={hint} />}</span>
      <input type="text" value={value} placeholder={placeholder} spellCheck={false} onChange={(event) => onChange(event.target.value)} className="h-9 w-full rounded-sm border border-border bg-background px-3 font-mono text-sm text-foreground outline-none placeholder:text-foreground-subtle focus:border-primary" />
    </label>
  );
}

const MARGIN_LIMITS = { min: 0, max: 60 } as const;

/**
 * Ebook pages are symmetric, so the common case is one value per axis: the
 * horizontal slider sets left and right, the vertical one top and bottom.
 * Individual sides stay editable in the advanced settings.
 */
function MarginSliders({
  options,
  onChange,
}: {
  options: ConversionOptions;
  onChange: (updates: Partial<ConversionOptions>) => void;
}) {
  const { t } = useTranslation();
  const horizontal = Math.round((options.pdfMarginLeftMm + options.pdfMarginRightMm) / 2);
  const vertical = Math.round((options.pdfMarginTopMm + options.pdfMarginBottomMm) / 2);
  const uneven = options.pdfMarginLeftMm !== options.pdfMarginRightMm || options.pdfMarginTopMm !== options.pdfMarginBottomMm;
  return (
    <div className="space-y-3">
      <RangeOption
        label={t("conversion:options.pdf.marginHorizontal")}
        value={horizontal}
        min={MARGIN_LIMITS.min}
        max={MARGIN_LIMITS.max}
        suffix="mm"
        onChange={(value) => onChange({ pdfMarginLeftMm: value, pdfMarginRightMm: value })}
      />
      <RangeOption
        label={t("conversion:options.pdf.marginVertical")}
        value={vertical}
        min={MARGIN_LIMITS.min}
        max={MARGIN_LIMITS.max}
        suffix="mm"
        onChange={(value) => onChange({ pdfMarginTopMm: value, pdfMarginBottomMm: value })}
      />
      {uneven && (
        <p className="text-[11px] leading-snug text-foreground-subtle">{t("conversion:options.pdf.marginUneven")}</p>
      )}
    </div>
  );
}
