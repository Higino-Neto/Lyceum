/**
 * The new converter (lyceum-convert, Rust compiled to WebAssembly) as a second
 * engine, chosen with `conversionOptions.engine = "next"`. It reads and writes
 * fewer formats than the main pipeline and has fewer options, so a conversion
 * it cannot do as asked stays with the main one, with a warning that says why.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { apnxSidecarPath } from "../kindle/apnxWriter";
import type { BookFormat, LyceumBookMetadata, LyceumConversionOptions } from "../schema/types";
import type { ConvertViaLyceumOptions, ConvertViaLyceumResult } from "./convert";
import { DEFAULT_CONVERSION_OPTIONS } from "./defaults";
import { NEXT_ENGINE_INPUT_EXTENSIONS, NEXT_ENGINE_ONLY_OUTPUTS, NEXT_ENGINE_ONLY_SOURCES } from "./inputFormats";

interface EngineOptions {
  setTimestamp(seconds: number): void;
  /** Any choice the engine lists in capabilities.json; throws on a wrong value. */
  set(name: string, value: string): void;
  setCover(data: Uint8Array): void;
}

interface EngineConversion {
  takeData(): Uint8Array;
  takePages(): Uint8Array | undefined;
  warnings(): string[];
}

interface Engine {
  Options: new () => EngineOptions;
  convert(data: Uint8Array, to: string, options: EngineOptions): EngineConversion;
  /** Newer engines: the name of the source settles what its bytes cannot tell. */
  convertFrom?(data: Uint8Array, from: string, to: string, options: EngineOptions): EngineConversion;
}

/** What the engine reads, writes and takes, written next to it when it is built. */
interface Capabilities {
  formats: { read: string[]; write: string[] };
  choices: Array<{ name: string; value: string; help: string; formats: string[] }>;
}

const ENTRY = "lyceum_wasm.cjs";
/** For an engine built before it described itself. */
const FALLBACK: Capabilities = { formats: { read: ["epub", "pdf"], write: ["epub", "pdf", "azw3"] }, choices: [] };

/** Choices the new engine does not have: they only matter away from the default. */
const ANY_TARGET: ReadonlyArray<keyof LyceumConversionOptions> = [
  "preserveCover", "preserveMetadata", "generateIndex", "imagePreset",
];
const PER_TARGET: Partial<Record<BookFormat, ReadonlyArray<keyof LyceumConversionOptions>>> = {
  pdf: ["pdfLineHeight", "pdfParagraphSpacingEm", "pdfChapterPageBreaks", "pdfIncludeToc", "pdfGenerateOutline"],
  epub: ["epubFlowSize"],
};
const FROM_PDF: ReadonlyArray<keyof LyceumConversionOptions> = ["epubLineHeight", "epubParagraphSpacingEm"];

/** The app's Kindle choices as devices of the engine. */
const KINDLE_DEVICES: Record<NonNullable<LyceumConversionOptions["kindleProfile"]>, string> = {
  "kindle-compatible": "generic",
  "legacy-paperwhite": "kindle",
  "modern-kindle": "kindle",
  scribe: "kindle-scribe",
};

/** Folder of the engine, or null when this build does not have it. */
export function findNextEngine(): string | null {
  const candidates: string[] = [];
  if (process.env.LYCEUM_CONVERT_ENGINE) candidates.push(process.env.LYCEUM_CONVERT_ENGINE);
  const packaged = (process as { resourcesPath?: string }).resourcesPath;
  if (packaged) candidates.push(path.join(packaged, "convert-engine"));
  // From sources or a local build: some folder above this file is the project.
  let folder = path.dirname(fileURLToPath(import.meta.url));
  for (let up = 0; up < 6; up += 1) {
    candidates.push(path.join(folder, "resources", "convert-engine"));
    folder = path.dirname(folder);
  }
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, ENTRY))) ?? null;
}

const capabilitiesCache = new Map<string, Capabilities>();

/** What the engine in this folder can do. */
export function nextEngineCapabilities(folder: string | null = findNextEngine()): Capabilities {
  if (!folder) return FALLBACK;
  let known = capabilitiesCache.get(folder);
  if (!known) {
    try {
      known = JSON.parse(fs.readFileSync(path.join(folder, "capabilities.json"), "utf8")) as Capabilities;
    } catch {
      known = FALLBACK;
    }
    capabilitiesCache.set(folder, known);
  }
  return known;
}

/** Why the new engine cannot do this conversion as asked; null when it can. */
export function nextEngineLimit(source: BookFormat, target: BookFormat, options: LyceumConversionOptions = {}): string | null {
  const { formats } = nextEngineCapabilities();
  if (!formats.read.includes(source) || !formats.write.includes(target)) return `${source.toUpperCase()} to ${target.toUpperCase()}`;
  const defaults: LyceumConversionOptions = DEFAULT_CONVERSION_OPTIONS;
  const keys = [...ANY_TARGET, ...(PER_TARGET[target] ?? []), ...(source === "pdf" ? FROM_PDF : [])];
  const changed = keys.find((key) => options[key] !== undefined && options[key] !== defaults[key]);
  if (changed) return `the option ${changed}`;
  if (source === "pdf" && options.epubLayout === "fixed-layout") return "fixed-layout pages";
  if (target === "azw3" && options.kindleFontSizes === "original") return "the option kindleFontSizes";
  if (target !== "pdf") {
    if (options.pageNumbers === "target-count" || options.charsPerPage) return "this choice of page numbers";
  }
  return null;
}

/** Choices about the look of the text, which the current converter does not have. */
function asksForNextEngine(target: BookFormat, options: LyceumConversionOptions = {}): boolean {
  if (target !== "epub" && target !== "azw3") return false;
  return Boolean(options.textSizePercent && options.textSizePercent !== 100)
    || Boolean(options.textParagraphs && options.textParagraphs !== "book")
    || Boolean(options.textAlign && options.textAlign !== "book")
    || Boolean(options.tocSelector?.trim() || options.chapterBreakSelector?.trim());
}

/** Does this conversion go to the new engine? */
export function usesNextEngine(source: BookFormat, target: BookFormat, options?: LyceumConversionOptions): boolean {
  if (requiresNextEngine(source, target)) return findNextEngine() !== null;
  return (options?.engine === "next" || asksForNextEngine(target, options)) && nextEngineLimit(source, target, options) === null && findNextEngine() !== null;
}

/** Conversions no other engine does: they go to the new one whatever the setting. */
export function requiresNextEngine(source: BookFormat, target: BookFormat): boolean {
  return NEXT_ENGINE_ONLY_SOURCES.has(source) || NEXT_ENGINE_ONLY_OUTPUTS.has(target);
}

/**
 * The format of a file only the new engine reads, by its name; null when the
 * file is not one, or this build has no such engine.
 */
export function nextEngineInputFormat(fileName: string): BookFormat | null {
  const extension = path.extname(fileName).toLowerCase();
  const format = NEXT_ENGINE_INPUT_EXTENSIONS[extension];
  if (!format || !findNextEngine()) return null;
  return nextEngineCapabilities().formats.read.includes(extension.slice(1)) ? format : null;
}

/** Extensions, without the dot, of the files only the new engine reads. */
export function nextEngineInputExtensions(): string[] {
  return Object.keys(NEXT_ENGINE_INPUT_EXTENSIONS)
    .filter((extension) => nextEngineInputFormat(extension) !== null)
    .map((extension) => extension.slice(1));
}

/** Warning for a conversion that asked for the new engine and did not get it. */
export function nextEngineFallbackWarning(source: BookFormat, target: BookFormat, options?: LyceumConversionOptions): string | null {
  if ((options?.engine !== "next" && !asksForNextEngine(target, options)) || usesNextEngine(source, target, options)) return null;
  const reason = nextEngineLimit(source, target, options);
  return reason
    ? `The new converter does not cover ${reason}: the current one was used.`
    : "The new converter is not part of this build: the current one was used.";
}

/**
 * Every conversion gets its own instance. WebAssembly memory never shrinks, and
 * an instance that failed halfway is not safe to use again.
 */
function loadEngine(folder: string): Engine {
  const load = createRequire(import.meta.url);
  const entry = load.resolve(path.join(folder, ENTRY));
  delete load.cache[entry];
  try {
    return load(entry) as Engine;
  } finally {
    delete load.cache[entry];
  }
}

function engineMetadata(metadata: Partial<LyceumBookMetadata>): Array<[string, string]> {
  const subjects = Array.isArray(metadata.subject) ? metadata.subject.join("; ") : metadata.subject;
  const fields: Array<[string, string | undefined]> = [
    ["title", metadata.title],
    ["title-sort", metadata.titleSort],
    ["author", metadata.author],
    ["author-sort", metadata.authorSort],
    ["language", metadata.language],
    ["publisher", metadata.publisher],
    ["description", metadata.description],
    ["published", metadata.publishDate],
    ["subjects", subjects],
    ["series", metadata.series],
    ["series-position", metadata.seriesIndex],
    ["isbn", metadata.isbn],
    ["asin", metadata.asin],
    ["identifier", metadata.identifier],
  ];
  return fields.filter((field): field is [string, string] => Boolean(field[1]));
}

/** Page count of an APNX file: a u16 after the content header. */
function apnxPageCount(apnx: Uint8Array): number {
  const view = new DataView(apnx.buffer, apnx.byteOffset, apnx.byteLength);
  return view.getUint16(12 + view.getUint32(8) + 4);
}

/** The same book gets the same identifier every time it is converted. */
function stableIdentifier(request: Partial<Pick<ConvertViaLyceumOptions, "sourcePath" | "metadata">>): string {
  const seed = [request.metadata?.title, request.metadata?.author, path.basename(request.sourcePath ?? "")].join("|");
  const hex = createHash("sha256").update(seed).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

/** The app's choices, in the engine's words. */
export function engineChoices(request: Pick<ConvertViaLyceumOptions, "targetFormat" | "metadata" | "conversionOptions"> & { sourcePath?: string }): Array<[string, string]> {
  const { targetFormat, conversionOptions = {} } = request;
  const choices = engineMetadata(request.metadata ?? {});
  if (conversionOptions.printPageCount) choices.push(["pages", String(conversionOptions.printPageCount)]);
  if (conversionOptions.imageGrayscale) choices.push(["grey", "yes"]);
  // The engine draws a cover for e-books without one unless told not to.
  if (conversionOptions.generateCover === false && ["epub", "kepub", "azw3"].includes(targetFormat)) {
    choices.push(["draw-cover", "no"]);
  }
  if (conversionOptions.bookDetailsPage) choices.push(["jacket", "yes"]);
  if (conversionOptions.typographicPunctuation) choices.push(["punctuation", "typographic"]);
  if (conversionOptions.polishFiles) choices.push(["polish", "yes"]);
  if (conversionOptions.textSizePercent && conversionOptions.textSizePercent !== 100) {
    choices.push(["text-size", String(conversionOptions.textSizePercent)]);
  }
  if (conversionOptions.textParagraphs === "indent" || conversionOptions.textParagraphs === "space") {
    choices.push(["paragraphs", conversionOptions.textParagraphs]);
  }
  if (conversionOptions.textAlign === "justify") choices.push(["justify", "yes"]);
  if (conversionOptions.textAlign === "left") choices.push(["justify", "no"]);
  if (conversionOptions.tocSelector?.trim()) choices.push(["toc-1", conversionOptions.tocSelector.trim()]);
  if (conversionOptions.chapterBreakSelector?.trim()) {
    choices.push(["break-before", conversionOptions.chapterBreakSelector.trim()]);
  }
  // The number of the store edition, which some files carry, makes a Kindle look
  // for the pages of that edition instead of those that go with this file.
  if (targetFormat === "azw3" && !request.metadata?.asin) choices.push(["asin", stableIdentifier(request)]);
  if (targetFormat === "azw3" && conversionOptions.kindleProfile) {
    choices.push(["profile", KINDLE_DEVICES[conversionOptions.kindleProfile] ?? "generic"]);
  }
  if (targetFormat === "pdf") {
    const page = { ...DEFAULT_CONVERSION_OPTIONS, ...conversionOptions };
    choices.push(["page", page.pdfPageSize.toLowerCase()]);
    const margins = [page.pdfMarginTopMm, page.pdfMarginRightMm, page.pdfMarginBottomMm, page.pdfMarginLeftMm];
    choices.push(["margin", margins.map((margin) => `${margin}mm`).join(",")]);
    choices.push(["font-size", String(page.pdfFontSizePt)]);
    if (page.pdfHeader.trim()) choices.push(["header", page.pdfHeader.trim()]);
    if (page.pdfFooter.trim()) choices.push(["footer", page.pdfFooter.trim()]);
  }
  return choices;
}

function engineOptions(engine: Engine, request: ConvertViaLyceumOptions): EngineOptions {
  const options = new engine.Options();
  options.setTimestamp(Math.floor(Date.now() / 1000));
  for (const [name, value] of engineChoices(request)) options.set(name, value);
  return options;
}

export async function convertWithNextEngine(request: ConvertViaLyceumOptions): Promise<ConvertViaLyceumResult> {
  const folder = findNextEngine();
  if (!folder) throw new Error("The new converter is not part of this build.");
  const { targetFormat, conversionOptions = {}, onProgress } = request;
  const started = performance.now();
  onProgress?.(0.05, "Lendo livro");
  const source = await fs.promises.readFile(request.sourcePath);
  const engine = loadEngine(folder);

  const options = engineOptions(engine, request);
  onProgress?.(0.15, "Convertendo livro");
  const converted = engine.convertFrom
    ? engine.convertFrom(source, request.sourceFormat, targetFormat, options)
    : engine.convert(source, targetFormat, options);
  onProgress?.(0.9, "Gravando arquivo");
  await fs.promises.writeFile(request.outputPath, converted.takeData());
  const pages = targetFormat === "azw3" && conversionOptions.pageNumbers !== "off" ? converted.takePages() : undefined;
  if (pages) await fs.promises.writeFile(apnxSidecarPath(request.outputPath), pages);
  onProgress?.(1, "Livro convertido");

  return {
    packageRoot: "",
    outputPath: request.outputPath,
    importReport: { sourceFormat: request.sourceFormat, contentKinds: ["textual"], warnings: [], stats: {} },
    exportReport: {
      outputFormat: targetFormat,
      warnings: converted.warnings(),
      stats: {
        engine: "next",
        elapsedMs: Math.round(performance.now() - started),
        ...(pages ? { pageCount: apnxPageCount(pages) } : {}),
      },
    },
  };
}
