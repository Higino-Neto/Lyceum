/**
 * The new converter (lyceum-convert, Rust compiled to WebAssembly) as a second
 * engine, chosen with `conversionOptions.engine = "next"`. It reads and writes
 * fewer formats than the main pipeline and has fewer options, so a conversion
 * it cannot do as asked stays with the main one, with a warning that says why.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { apnxSidecarPath } from "../kindle/apnxWriter";
import type { BookFormat, LyceumBookMetadata, LyceumConversionOptions } from "../schema/types";
import type { ConvertViaLyceumOptions, ConvertViaLyceumResult } from "./convert";
import { DEFAULT_CONVERSION_OPTIONS } from "./defaults";

interface EngineOptions {
  setTimestamp(seconds: number): void;
  setTitle(title: string): void;
  setMetadata(field: string, value: string): void;
  setPage(width: number, height: number): void;
  setMargins(top: number, right: number, bottom: number, left: number): void;
  setFontSize(size: number): void;
  setPageCount(pages: number): void;
}

interface EngineConversion {
  takeData(): Uint8Array;
  takePages(): Uint8Array | undefined;
  warnings(): string[];
}

interface Engine {
  Options: new () => EngineOptions;
  convert(data: Uint8Array, to: string, options: EngineOptions): EngineConversion;
}

const ENTRY = "lyceum_wasm.cjs";
const SOURCES: readonly BookFormat[] = ["epub", "pdf"];
const TARGETS: readonly BookFormat[] = ["epub", "pdf", "azw3"];

/** Choices the new engine does not have: they only matter away from the default. */
const ANY_TARGET: ReadonlyArray<keyof LyceumConversionOptions> = [
  "preserveCover", "preserveMetadata", "generateIndex", "imagePreset", "imageGrayscale",
];
const PER_TARGET: Partial<Record<BookFormat, ReadonlyArray<keyof LyceumConversionOptions>>> = {
  pdf: ["pdfLineHeight", "pdfParagraphSpacingEm", "pdfChapterPageBreaks", "pdfIncludeToc", "pdfGenerateOutline"],
  epub: ["epubFlowSize"],
};
const FROM_PDF: ReadonlyArray<keyof LyceumConversionOptions> = ["epubLineHeight", "epubParagraphSpacingEm"];

const PAGE_SIZES = { A4: [595.28, 841.89], A5: [419.53, 595.28], Letter: [612, 792], Legal: [612, 1008] } as const;
const POINTS_PER_MM = 72 / 25.4;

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

/** Why the new engine cannot do this conversion as asked; null when it can. */
export function nextEngineLimit(source: BookFormat, target: BookFormat, options: LyceumConversionOptions = {}): string | null {
  if (!SOURCES.includes(source) || !TARGETS.includes(target)) return `${source.toUpperCase()} to ${target.toUpperCase()}`;
  const defaults: LyceumConversionOptions = DEFAULT_CONVERSION_OPTIONS;
  const keys = [...ANY_TARGET, ...(PER_TARGET[target] ?? []), ...(source === "pdf" ? FROM_PDF : [])];
  const changed = keys.find((key) => options[key] !== undefined && options[key] !== defaults[key]);
  if (changed) return `the option ${changed}`;
  if (source === "pdf" && options.epubLayout === "fixed-layout") return "fixed-layout pages";
  if (target === "azw3" && options.kindleFontSizes === "original") return "the option kindleFontSizes";
  if (target !== "pdf") {
    if (options.pageNumbers === "estimate" || options.pageNumbers === "target-count" || options.charsPerPage) return "this choice of page numbers";
  }
  return null;
}

/** Does this conversion go to the new engine? */
export function usesNextEngine(source: BookFormat, target: BookFormat, options?: LyceumConversionOptions): boolean {
  return options?.engine === "next" && nextEngineLimit(source, target, options) === null && findNextEngine() !== null;
}

/** Warning for a conversion that asked for the new engine and did not get it. */
export function nextEngineFallbackWarning(source: BookFormat, target: BookFormat, options?: LyceumConversionOptions): string | null {
  if (options?.engine !== "next" || usesNextEngine(source, target, options)) return null;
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

export async function convertWithNextEngine(request: ConvertViaLyceumOptions): Promise<ConvertViaLyceumResult> {
  const folder = findNextEngine();
  if (!folder) throw new Error("The new converter is not part of this build.");
  const { targetFormat, conversionOptions = {}, onProgress } = request;
  const started = performance.now();
  onProgress?.(0.05, "Lendo livro");
  const source = await fs.promises.readFile(request.sourcePath);
  const engine = loadEngine(folder);

  const options = new engine.Options();
  options.setTimestamp(Math.floor(Date.now() / 1000));
  for (const [field, value] of engineMetadata(request.metadata ?? {})) options.setMetadata(field, value);
  if (conversionOptions.printPageCount) options.setPageCount(conversionOptions.printPageCount);
  if (targetFormat === "pdf") {
    const page = { ...DEFAULT_CONVERSION_OPTIONS, ...conversionOptions };
    const [width, height] = PAGE_SIZES[page.pdfPageSize];
    options.setPage(width, height);
    const margins = [page.pdfMarginTopMm, page.pdfMarginRightMm, page.pdfMarginBottomMm, page.pdfMarginLeftMm];
    const [top, right, bottom, left] = margins.map((margin) => margin * POINTS_PER_MM) as [number, number, number, number];
    options.setMargins(top, right, bottom, left);
    options.setFontSize(page.pdfFontSizePt);
  }

  onProgress?.(0.15, "Convertendo livro");
  const converted = engine.convert(source, targetFormat, options);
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
