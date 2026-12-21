import type { BookWithThumbnail } from "../types/LibraryTypes";
import { DEFAULT_CONVERSION_OPTIONS, conversionOptionsForProfile } from "../lib/lyceum/conversion/defaults";
import { translate } from "../i18n";
import { CONVERTIBLE_INPUT_FORMATS, NEXT_ENGINE_ONLY_OUTPUTS, NEXT_ENGINE_ONLY_SOURCES } from "../lib/lyceum/conversion/inputFormats";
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

/** Outputs only the new converter writes. */
export const NEXT_ENGINE_ONLY_TARGETS = NEXT_ENGINE_ONLY_OUTPUTS as ReadonlySet<ConversionOutputFormat>;

export function canConvertBook(
  book: BookWithThumbnail,
  targetFormat: ConversionOutputFormat,
  nextEngine?: { read: string[]; write: string[] } | null,
): boolean {
  const sourceFormat = inferFormat(book);
  if (NEXT_ENGINE_ONLY_TARGETS.has(targetFormat) || NEXT_ENGINE_ONLY_SOURCES.has(sourceFormat)) {
    return sourceFormat !== targetFormat && Boolean(nextEngine?.write.includes(targetFormat) && nextEngine.read.includes(sourceFormat));
  }
  return supportedInputs.has(sourceFormat) && sourceFormat !== targetFormat;
}

export function getBookSourceFormat(book: BookWithThumbnail): string {
  return inferFormat(book) || translate("conversion:formats.unknownFile");
}
