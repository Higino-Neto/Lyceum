import { describe, expect, it } from "vitest";
import { defaultConversionOptions } from "../contexts/ConversionQueueContext";
import { PDF_LAYOUT_PRESETS, matchPdfLayoutPreset } from "../pages/Conversion/pdfLayoutPresets";

describe("PDF layout presets", () => {
  it("recognizes the default options as the standard preset", () => {
    expect(matchPdfLayoutPreset(defaultConversionOptions)).toBe("standard");
  });

  it("uses 20 mm margins, 14 pt, 1.5 line height and 0.5 em paragraphs by default", () => {
    expect(defaultConversionOptions).toMatchObject({
      pdfMarginTopMm: 20, pdfMarginBottomMm: 20, pdfMarginLeftMm: 20, pdfMarginRightMm: 20,
      pdfFontSizePt: 14, pdfLineHeight: 1.5, pdfParagraphSpacingEm: 0.5,
    });
  });

  it("reports a custom layout once a value is changed", () => {
    expect(matchPdfLayoutPreset({ ...PDF_LAYOUT_PRESETS.print })).toBe("print");
    expect(matchPdfLayoutPreset({ ...PDF_LAYOUT_PRESETS.print, pdfFontSizePt: 13 })).toBeNull();
  });
});
