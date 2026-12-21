/**
 * Command-line flags for every field of LyceumConversionOptions. The record is
 * keyed by option name and typed against the engine's interface, so adding an
 * engine option without a flag is a type error.
 */
import { IMAGE_PRESET_IDS, IMAGE_DIMENSION_LIMITS, IMAGE_QUALITY_LIMITS } from "../../lib/lyceum/images/imagePresets";
import { DEFAULT_CONVERSION_OPTIONS } from "../../lib/lyceum/conversion/defaults";
import type { BookFormat, LyceumConversionOptions } from "../../lib/lyceum/schema/types";
import type { OptionSpec, OptionValue } from "../framework/types";

export type ConversionOptionKey = keyof LyceumConversionOptions;

/** Formats an option affects. `input` restricts by source format, `output` by target. */
export interface OptionScope {
  output?: readonly BookFormat[];
  input?: readonly BookFormat[];
  /** Applies to every conversion. */
  all?: true;
}

export interface ConversionFlag {
  key: ConversionOptionKey;
  spec: OptionSpec;
  scope: OptionScope;
  /** Converts the flag value to the engine value (units, aliases). */
  toEngine?: (value: OptionValue) => unknown;
  /** True when the engine does not act on the option yet (shown in --list-options). */
  pending?: string;
}

const TEXT_OUTPUTS: BookFormat[] = ["epub", "azw3", "kfx", "pdf", "html", "txt"];
const REFLOW_OUTPUTS: BookFormat[] = ["epub", "azw3", "kfx"];
const KINDLE_OUTPUTS: BookFormat[] = ["azw3", "kfx"];
const PAGED_OUTPUTS: BookFormat[] = ["epub", "azw3", "kfx"];

const GROUP_GENERAL = "Conversion options";
const GROUP_IMAGES = "Image options";
const GROUP_PDF = "PDF output options";
const GROUP_EPUB = "EPUB/fixed-layout options (PDF input)";
const GROUP_KINDLE = "Kindle output options";
const GROUP_TEXT = "TXT and HTML options";
const GROUP_PAGES = "Page number options";

function defaultText(key: ConversionOptionKey): string | undefined {
  const value = (DEFAULT_CONVERSION_OPTIONS as LyceumConversionOptions)[key];
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value ? "on" : "off";
  return String(value);
}

function flag(key: ConversionOptionKey, scope: OptionScope, spec: Omit<OptionSpec, "defaultText"> & { defaultText?: string }, extra: Partial<ConversionFlag> = {}): ConversionFlag {
  return { key, scope, spec: { defaultText: defaultText(key), ...spec }, ...extra };
}

export const CONVERSION_FLAGS: Record<ConversionOptionKey, ConversionFlag> = {
  engine: flag("engine", { input: ["epub", "pdf"], output: ["epub", "pdf", "azw3"] }, {
    name: "engine", type: "enum", choices: ["current", "next"], group: GROUP_GENERAL, defaultText: "current",
    description: "Converter to use. next is the new one, still in test; what it does not cover stays with the current one.",
  }),
  preserveCover: flag("preserveCover", { all: true }, {
    name: "preserve-cover", type: "boolean", negatable: true, group: GROUP_GENERAL,
    description: "Keep the source cover in the output (--no-preserve-cover drops it).",
  }),
  generateCover: flag("generateCover", { output: ["epub", "azw3", "kfx"] }, {
    name: "generate-cover", type: "boolean", negatable: true, group: GROUP_GENERAL,
    description: "Draw a title and author cover when the book has none (--no-generate-cover leaves it without).",
  }),
  bookDetailsPage: flag("bookDetailsPage", { output: ["epub", "azw3"] }, {
    name: "book-details-page", type: "boolean", negatable: true, group: GROUP_GENERAL,
    description: "Add a page after the cover with title, authors, series and description (new converter).",
  }),
  typographicPunctuation: flag("typographicPunctuation", { output: ["epub", "azw3"] }, {
    name: "typographic-punctuation", type: "boolean", negatable: true, group: GROUP_GENERAL,
    description: "Curly quotes, dashes and ellipses in the manner of the book's language (new converter).",
  }),
  textSizePercent: flag("textSizePercent", { output: ["epub", "azw3"] }, {
    name: "text-size", type: "number", min: 60, max: 200, group: GROUP_GENERAL, valueName: "PERCENT",
    description: "Text size in percent of the book's own (new converter).",
  }),
  textParagraphs: flag("textParagraphs", { output: ["epub", "azw3"] }, {
    name: "paragraphs", type: "enum", group: GROUP_GENERAL, choices: ["book", "indent", "space"],
    description: "Paragraphs told apart by an indent or a blank line (new converter).",
  }),
  textAlign: flag("textAlign", { output: ["epub", "azw3"] }, {
    name: "text-align", type: "enum", group: GROUP_GENERAL, choices: ["book", "justify", "left"],
    description: "Justified or ragged text (new converter).",
  }),
  tocSelector: flag("tocSelector", { output: ["epub", "azw3", "pdf"] }, {
    name: "toc-selector", type: "string", group: GROUP_GENERAL, valueName: "CSS",
    description: "Titles of the contents, as CSS selectors (new converter).",
  }),
  chapterBreakSelector: flag("chapterBreakSelector", { output: ["epub", "azw3"] }, {
    name: "chapter-break-selector", type: "string", group: GROUP_GENERAL, valueName: "CSS",
    description: "Elements before which a chapter starts, as CSS selectors (new converter).",
  }),
  pdfHeader: flag("pdfHeader", { output: ["pdf"] }, {
    name: "pdf-header", type: "string", group: GROUP_PDF, valueName: "TEXT",
    description: "Line at the head of each page: {title}, {author}, {section}, {page}, {pages} (new converter).",
  }),
  pdfFooter: flag("pdfFooter", { output: ["pdf"] }, {
    name: "pdf-footer", type: "string", group: GROUP_PDF, valueName: "TEXT",
    description: "Line at the foot of each page, as for --pdf-header (new converter).",
  }),
  polishFiles: flag("polishFiles", { output: ["epub", "azw3"] }, {
    name: "polish", type: "boolean", negatable: true, group: GROUP_GENERAL,
    description: "Take out files nothing uses and pack pictures tighter, losing nothing (new converter).",
  }),
  preserveMetadata: flag("preserveMetadata", { all: true }, {
    name: "preserve-metadata", type: "boolean", negatable: true, group: GROUP_GENERAL,
    description: "Carry the source metadata into the output; --no-preserve-metadata keeps only title and language.",
  }),
  generateIndex: flag("generateIndex", { output: ["epub", "azw3", "kfx"] }, {
    name: "generate-index", type: "boolean", negatable: true, group: GROUP_GENERAL, aliases: ["toc"],
    description: "Write the table of contents (navigation) into the output.",
  }),
  imagePreset: flag("imagePreset", { all: true }, {
    name: "image-preset", type: "enum", choices: IMAGE_PRESET_IDS, group: GROUP_IMAGES, valueName: "PRESET",
    description: "Resize and recompress images for a device. \"custom\" uses --image-max-width/--image-max-height/--image-quality.",
  }),
  imageMaxWidth: flag("imageMaxWidth", { all: true }, {
    name: "image-max-width", type: "integer", min: IMAGE_DIMENSION_LIMITS.min, max: IMAGE_DIMENSION_LIMITS.max, group: GROUP_IMAGES, valueName: "PX",
    description: "Maximum image width in pixels for --image-preset custom.",
  }),
  imageMaxHeight: flag("imageMaxHeight", { all: true }, {
    name: "image-max-height", type: "integer", min: IMAGE_DIMENSION_LIMITS.min, max: IMAGE_DIMENSION_LIMITS.max, group: GROUP_IMAGES, valueName: "PX",
    description: "Maximum image height in pixels for --image-preset custom.",
  }),
  imageQuality: flag("imageQuality", { all: true }, {
    name: "image-quality", type: "integer", min: IMAGE_QUALITY_LIMITS.min, max: IMAGE_QUALITY_LIMITS.max, group: GROUP_IMAGES, valueName: "Q",
    description: "JPEG quality (or palette quality for PNG with transparency) for --image-preset custom.",
  }),
  imageGrayscale: flag("imageGrayscale", { all: true }, {
    name: "image-grayscale", type: "boolean", negatable: true, group: GROUP_IMAGES,
    description: "Convert images to grayscale for --image-preset custom.",
  }),
  pdfPageSize: flag("pdfPageSize", { output: ["pdf"] }, {
    name: "pdf-page-size", type: "enum", choices: ["A4", "A5", "Letter", "Legal"], group: GROUP_PDF, aliases: ["paper-size"], valueName: "SIZE",
    description: "Paper size of PDF output.",
  }),
  pdfMarginTopMm: flag("pdfMarginTopMm", { output: ["pdf"] }, {
    name: "pdf-margin-top", type: "number", min: 0, max: 60, group: GROUP_PDF, valueName: "MM", description: "Top page margin in millimetres.",
  }),
  pdfMarginBottomMm: flag("pdfMarginBottomMm", { output: ["pdf"] }, {
    name: "pdf-margin-bottom", type: "number", min: 0, max: 60, group: GROUP_PDF, valueName: "MM", description: "Bottom page margin in millimetres.",
  }),
  pdfMarginLeftMm: flag("pdfMarginLeftMm", { output: ["pdf"] }, {
    name: "pdf-margin-left", type: "number", min: 0, max: 60, group: GROUP_PDF, valueName: "MM", description: "Left page margin in millimetres.",
  }),
  pdfMarginRightMm: flag("pdfMarginRightMm", { output: ["pdf"] }, {
    name: "pdf-margin-right", type: "number", min: 0, max: 60, group: GROUP_PDF, valueName: "MM", description: "Right page margin in millimetres.",
  }),
  pdfLineHeight: flag("pdfLineHeight", { output: ["pdf"] }, {
    name: "pdf-line-height", type: "number", min: 1, max: 2.4, group: GROUP_PDF, valueName: "RATIO", description: "Line height of body text (multiple of the font size).",
  }),
  pdfParagraphSpacingEm: flag("pdfParagraphSpacingEm", { output: ["pdf"] }, {
    name: "pdf-paragraph-spacing", type: "number", min: 0, max: 3, group: GROUP_PDF, valueName: "EM", description: "Space after each paragraph, in em.",
  }),
  pdfFontSizePt: flag("pdfFontSizePt", { output: ["pdf"] }, {
    name: "pdf-font-size", type: "number", min: 7, max: 24, group: GROUP_PDF, aliases: ["pdf-default-font-size"], valueName: "PT", description: "Base font size in points.",
  }),
  pdfChapterPageBreaks: flag("pdfChapterPageBreaks", { output: ["pdf"] }, {
    name: "pdf-chapter-page-breaks", type: "boolean", negatable: true, group: GROUP_PDF, description: "Start every chapter on a new page.",
  }),
  pdfIncludeToc: flag("pdfIncludeToc", { output: ["pdf"] }, {
    name: "pdf-include-toc", type: "boolean", negatable: true, group: GROUP_PDF, description: "Print a table of contents page at the start of the PDF.",
  }),
  pdfGenerateOutline: flag("pdfGenerateOutline", { output: ["pdf"] }, {
    name: "pdf-outline", type: "boolean", negatable: true, group: GROUP_PDF, description: "Write the PDF outline (bookmarks) from the headings.",
  }),
  epubLayout: flag("epubLayout", { input: ["pdf"], output: REFLOW_OUTPUTS }, {
    name: "epub-layout", type: "enum", choices: ["auto", "reflow", "fixed-layout"], group: GROUP_EPUB, valueName: "LAYOUT",
    description: "For PDF input: reflow text, keep the page layout (fixed-layout), or decide per document (auto).",
  }),
  epubLineHeight: flag("epubLineHeight", { input: ["pdf"], output: REFLOW_OUTPUTS }, {
    name: "epub-line-height", type: "number", min: 1, max: 2.4, group: GROUP_EPUB, valueName: "RATIO", description: "Line height of reflowed text from PDF input.",
  }),
  epubParagraphSpacingEm: flag("epubParagraphSpacingEm", { input: ["pdf"], output: REFLOW_OUTPUTS }, {
    name: "epub-paragraph-spacing", type: "number", min: 0, max: 3, group: GROUP_EPUB, valueName: "EM", description: "Paragraph spacing of reflowed text from PDF input, in em.",
  }),
  epubFlowSize: flag("epubFlowSize", { output: ["epub"] }, {
    name: "flow-size", type: "number", min: 0, max: 100000, group: GROUP_GENERAL, valueName: "KB", defaultText: "260",
    description: "Split EPUB chapters larger than this many KB into several files, at block boundaries (0 never splits).",
  }),
  kindleProfile: flag("kindleProfile", { output: KINDLE_OUTPUTS }, {
    name: "kindle-profile", type: "enum", choices: ["legacy-paperwhite", "kindle-compatible", "modern-kindle", "scribe"], group: GROUP_KINDLE, valueName: "PROFILE",
    description: "Kindle generation to target: CSS and markup workarounds for its firmware.",
  }),
  kindleFontSizes: flag("kindleFontSizes", { output: KINDLE_OUTPUTS }, {
    name: "kindle-font-sizes", type: "enum", choices: ["kindle", "original"], group: GROUP_KINDLE, defaultText: "kindle",
    description: "\"kindle\" makes absolute font sizes relative so the reader's font setting applies; \"original\" keeps them.",
  }),
  txtChapterHeadings: flag("txtChapterHeadings", { output: ["txt"] }, {
    name: "txt-chapter-headings", type: "boolean", negatable: true, group: GROUP_TEXT, description: "Keep chapter headings in plain text output.",
  }),
  txtParagraphs: flag("txtParagraphs", { input: ["txt"] }, {
    name: "txt-paragraphs", type: "enum", choices: ["auto", "block", "single", "print", "unformatted", "off"], group: GROUP_TEXT, defaultText: "auto",
    description: "Paragraph layout of TXT input: block (blank lines), single (one per line), print (indented), unformatted (hard-wrapped), off (keep line breaks); auto decides from the text.",
  }),
  txtFormatting: flag("txtFormatting", { input: ["txt"] }, {
    name: "txt-formatting", type: "enum", choices: ["auto", "plain", "markdown", "textile"], group: GROUP_TEXT, defaultText: "auto",
    description: "Markup of TXT input; auto detects Markdown and Textile.",
  }),
  txtLineEnding: flag("txtLineEnding", { output: ["txt"] }, {
    name: "txt-line-ending", type: "enum", choices: ["lf", "crlf"], group: GROUP_TEXT, description: "Line endings of plain text output.",
  }),
  htmlIncludeToc: flag("htmlIncludeToc", { output: ["html"] }, {
    name: "html-include-toc", type: "boolean", negatable: true, group: GROUP_TEXT, description: "Put a linked table of contents at the start of HTML output.",
  }),
  pageNumbers: flag("pageNumbers", { output: PAGED_OUTPUTS }, {
    name: "page-numbers", type: "enum", choices: ["auto", "off", "target-count", "estimate"], group: GROUP_PAGES, defaultText: "auto",
    description: "Real page numbers (EPUB page-list, Kindle APNX). auto: publisher/PDF pages, else the print page count, else an estimate.",
  }),
  printPageCount: flag("printPageCount", { output: PAGED_OUTPUTS }, {
    name: "print-page-count", type: "integer", min: 1, max: 100000, group: GROUP_PAGES, valueName: "N",
    description: "Page count of the printed edition, spread over the text by target-count (and auto).",
  }),
  charsPerPage: flag("charsPerPage", { output: PAGED_OUTPUTS }, {
    name: "chars-per-page", type: "integer", min: 200, max: 20000, group: GROUP_PAGES, valueName: "N",
    description: "Visible characters per page for --page-numbers estimate.",
  }),
  labelLanguage: flag("labelLanguage", { all: true }, {
    name: "label-language", type: "string", group: GROUP_GENERAL, valueName: "LANG",
    description: "Language of generated titles such as \"Page 1\" (en, pt-br, es, fr, de).",
  }),
};

export const CONVERSION_FLAG_LIST: ConversionFlag[] = Object.values(CONVERSION_FLAGS);

export function conversionOptionSpecs(): OptionSpec[] {
  return CONVERSION_FLAG_LIST.map((entry) => entry.spec);
}

/** Does this option change anything for a source -> target conversion? */
export function flagApplies(entry: ConversionFlag, source: BookFormat | null, target: BookFormat | null): boolean {
  const { scope } = entry;
  if (scope.all) return true;
  if (scope.input && source && !scope.input.includes(source)) return false;
  if (scope.output && target && !scope.output.includes(target)) return false;
  if (scope.input && !source) return Boolean(!scope.output || !target || scope.output.includes(target));
  return true;
}

/** Engine options from parsed flags (only flags that were given). */
export function conversionOptionsFromFlags(options: Record<string, OptionValue>): LyceumConversionOptions {
  const result: Record<string, unknown> = {};
  for (const entry of CONVERSION_FLAG_LIST) {
    const value = options[entry.spec.name];
    if (value === undefined) continue;
    result[entry.key] = entry.toEngine ? entry.toEngine(value) : value;
  }
  return result as LyceumConversionOptions;
}

export { TEXT_OUTPUTS };
