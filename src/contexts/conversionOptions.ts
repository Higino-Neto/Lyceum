import type { BookWithThumbnail } from "../types/LibraryTypes";
import { DEFAULT_CONVERSION_OPTIONS, conversionOptionsForProfile } from "../lib/lyceum/conversion/defaults";
import { translate } from "../i18n";
import { CONVERTIBLE_INPUT_FORMATS } from "../lib/lyceum/conversion/inputFormats";
import type { ConversionOptions, ConversionOutputFormat, ConversionProfile } from "./ConversionQueueContext";

// Pure conversion defaults and format rules, kept apart from the provider so
// the context module only exports React components and hooks.

export const defaultConversionOptions: ConversionOptions = { ...DEFAULT_CONVERSION_OPTIONS };

export function getOptionsForProfile(profile: ConversionProfile): ConversionOptions {
  return conversionOptionsForProfile(profile);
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
