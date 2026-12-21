/**
 * Conversion defaults and named profiles shared by the desktop conversion
 * dialog and the command line, so both produce the same file for the same
 * input when no option is changed. Pure data: safe for the renderer.
 */
import { DEFAULT_CUSTOM_IMAGE_SETTINGS } from "../images/imagePresets";
import type { LyceumConversionOptions } from "../schema/types";

type OptionalDefaults = "engine" | "pageNumbers" | "printPageCount" | "charsPerPage" | "kindleFontSizes" | "labelLanguage";

export type ConversionDefaults = Required<Omit<LyceumConversionOptions, OptionalDefaults>> & LyceumConversionOptions;

export const DEFAULT_CONVERSION_OPTIONS: ConversionDefaults = {
  preserveCover: true,
  generateCover: true,
  bookDetailsPage: false,
  typographicPunctuation: false,
  polishFiles: false,
  textSizePercent: 100,
  textParagraphs: "book",
  textAlign: "book",
  tocSelector: "",
  pdfHeader: "",
  pdfFooter: "",
  chapterBreakSelector: "",
  preserveMetadata: true,
  generateIndex: true,
  imagePreset: "original",
  imageMaxWidth: DEFAULT_CUSTOM_IMAGE_SETTINGS.maxWidth,
  imageMaxHeight: DEFAULT_CUSTOM_IMAGE_SETTINGS.maxHeight,
  imageQuality: DEFAULT_CUSTOM_IMAGE_SETTINGS.quality,
  imageGrayscale: false,
  pdfPageSize: "A4",
  pdfMarginTopMm: 20,
  pdfMarginBottomMm: 20,
  pdfMarginLeftMm: 20,
  pdfMarginRightMm: 20,
  pdfLineHeight: 1.5,
  pdfParagraphSpacingEm: 0.5,
  pdfFontSizePt: 14,
  pdfChapterPageBreaks: true,
  pdfIncludeToc: false,
  pdfGenerateOutline: true,
  epubLayout: "auto",
  epubLineHeight: 1.45,
  epubParagraphSpacingEm: 0.9,
  epubFlowSize: 260,
  kindleProfile: "kindle-compatible",
  txtChapterHeadings: true,
  txtParagraphs: "auto",
  txtFormatting: "auto",
  txtLineEnding: "crlf",
  htmlIncludeToc: true,
};

/** Named option sets offered by the conversion dialog. */
export const CONVERSION_PROFILE_IDS = ["ereader", "light", "compatible"] as const;
export type ConversionProfileId = (typeof CONVERSION_PROFILE_IDS)[number];

export function conversionOptionsForProfile(profile: ConversionProfileId): ConversionDefaults {
  const base = { ...DEFAULT_CONVERSION_OPTIONS };
  if (profile === "light") {
    base.generateIndex = false;
    base.epubLayout = "reflow";
  } else if (profile === "compatible") {
    base.epubLayout = "fixed-layout";
  }
  return base;
}
