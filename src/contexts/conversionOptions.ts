import type { BookWithThumbnail } from "../types/LibraryTypes";
import { DEFAULT_CUSTOM_IMAGE_SETTINGS } from "../lib/lyceum/images/imagePresets";
import { translate } from "../i18n";
import { CONVERTIBLE_INPUT_FORMATS } from "../lib/lyceum/conversion/inputFormats";
import type { ConversionOptions, ConversionOutputFormat, ConversionProfile } from "./ConversionQueueContext";

// Pure conversion defaults and format rules, kept apart from the provider so
// the context module only exports React components and hooks.

export const defaultConversionOptions: ConversionOptions = {
  preserveCover: true,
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
  kindleProfile: "kindle-compatible",
  txtChapterHeadings: true,
  txtLineEnding: "crlf",
  htmlIncludeToc: true,
};

export function getOptionsForProfile(profile: ConversionProfile): ConversionOptions {
  const base = { ...defaultConversionOptions };
  if (profile === "light") {
    base.generateIndex = false;
    base.epubLayout = "reflow";
  } else if (profile === "compatible") {
    base.epubLayout = "fixed-layout";
  }
  return base;
}

const supportedInputs = new Set<string>(CONVERTIBLE_INPUT_FORMATS);

export function isSupportedConversionInput(format: string): boolean {
  return supportedInputs.has(format);
}

function inferFormat(book: BookWithThumbnail): string {
  return (book.fileType || book.filePath.split(".").pop() || "").toLowerCase();
}

export function canConvertBook(
  book: BookWithThumbnail,
  targetFormat: ConversionOutputFormat,
): boolean {
  const sourceFormat = inferFormat(book);
  return supportedInputs.has(sourceFormat) && sourceFormat !== targetFormat;
}

export function getBookSourceFormat(book: BookWithThumbnail): string {
  return inferFormat(book) || translate("conversion:formats.unknownFile");
}
