import type { ConversionOptions } from "../../contexts/ConversionQueueContext";

export type PdfLayoutPresetId = "standard" | "screen" | "ereader" | "paperback" | "print" | "large";

export type PdfLayoutValues = Pick<
  ConversionOptions,
  | "pdfPageSize"
  | "pdfMarginTopMm"
  | "pdfMarginBottomMm"
  | "pdfMarginLeftMm"
  | "pdfMarginRightMm"
  | "pdfFontSizePt"
  | "pdfLineHeight"
  | "pdfParagraphSpacingEm"
>;

/**
 * Typographic presets for EPUB → PDF. "standard" is the default PDF
 * (A4, 20 mm margins, 14 pt, 1.5 line height, 0.5 em paragraphs); the others
 * are calibrated relative to it:
 * - screen: a little denser for reading on a monitor or tablet.
 * - ereader: A5 page, thin margins, same 14 pt type (proportionally larger) for 6–7" screens.
 * - paperback: pocket-book proportions with classic margins (A5).
 * - print: academic print layout (ABNT NBR 14724: 3 cm top/left, 2 cm
 *   bottom/right, 12 pt, 1.5 line spacing).
 * - large: accessible large print, a step above the standard size.
 */
export const PDF_LAYOUT_PRESETS: Record<PdfLayoutPresetId, PdfLayoutValues> = {
  standard: {
    pdfPageSize: "A4",
    pdfMarginTopMm: 20,
    pdfMarginBottomMm: 20,
    pdfMarginLeftMm: 20,
    pdfMarginRightMm: 20,
    pdfFontSizePt: 14,
    pdfLineHeight: 1.5,
    pdfParagraphSpacingEm: 0.5,
  },
  screen: {
    pdfPageSize: "A4",
    pdfMarginTopMm: 15,
    pdfMarginBottomMm: 15,
    pdfMarginLeftMm: 15,
    pdfMarginRightMm: 15,
    pdfFontSizePt: 13,
    pdfLineHeight: 1.45,
    pdfParagraphSpacingEm: 0.5,
  },
  ereader: {
    pdfPageSize: "A5",
    pdfMarginTopMm: 8,
    pdfMarginBottomMm: 8,
    pdfMarginLeftMm: 8,
    pdfMarginRightMm: 8,
    pdfFontSizePt: 14,
    pdfLineHeight: 1.45,
    pdfParagraphSpacingEm: 0.4,
  },
  paperback: {
    pdfPageSize: "A5",
    pdfMarginTopMm: 18,
    pdfMarginBottomMm: 20,
    pdfMarginLeftMm: 16,
    pdfMarginRightMm: 16,
    pdfFontSizePt: 11.5,
    pdfLineHeight: 1.45,
    pdfParagraphSpacingEm: 0.4,
  },
  print: {
    pdfPageSize: "A4",
    pdfMarginTopMm: 30,
    pdfMarginBottomMm: 20,
    pdfMarginLeftMm: 30,
    pdfMarginRightMm: 20,
    pdfFontSizePt: 12,
    pdfLineHeight: 1.5,
    pdfParagraphSpacingEm: 0.5,
  },
  large: {
    pdfPageSize: "A4",
    pdfMarginTopMm: 22,
    pdfMarginBottomMm: 22,
    pdfMarginLeftMm: 22,
    pdfMarginRightMm: 22,
    pdfFontSizePt: 17,
    pdfLineHeight: 1.6,
    pdfParagraphSpacingEm: 0.7,
  },
};

export const PDF_LAYOUT_PRESET_IDS = Object.keys(PDF_LAYOUT_PRESETS) as PdfLayoutPresetId[];

/** The preset whose values all match the options, or `null` for a custom layout. */
export function matchPdfLayoutPreset(options: PdfLayoutValues): PdfLayoutPresetId | null {
  for (const id of PDF_LAYOUT_PRESET_IDS) {
    const preset = PDF_LAYOUT_PRESETS[id];
    const matches = (Object.keys(preset) as Array<keyof PdfLayoutValues>).every((key) => (
      typeof preset[key] === "number"
        ? Math.abs((options[key] as number) - (preset[key] as number)) < 1e-6
        : options[key] === preset[key]
    ));
    if (matches) return id;
  }
  return null;
}
