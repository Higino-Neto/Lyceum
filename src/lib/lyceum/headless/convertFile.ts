/**
 * File-to-file conversion without Electron: the same routing the desktop app
 * uses (Word -> PDF keeps its page layout, reflowable books -> PDF are
 * paginated by Chromium, everything else goes through the .lyceum pipeline),
 * with the PDF engine injected as an {@link HtmlToPdfRenderer}.
 *
 * Used by the command line; runs on plain Node (>= 20).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BookFormat,
  ExportReport,
  ImportReport,
  LyceumBookMetadata,
  LyceumConversionOptions,
} from "../schema/types";
import { convertViaLyceum, inferBookFormatFromPath, type ConvertViaLyceumResult } from "../conversion/convert";
import { findNextEngine, nextEngineCapabilities, usesNextEngine } from "../conversion/nextEngine";
import { NEXT_ENGINE_ONLY_OUTPUTS, NEXT_ENGINE_ONLY_SOURCES } from "../conversion/inputFormats";
import { buildConversionQualityReport } from "../conversion/reports";
import { createDefaultConversionRegistry } from "../conversion/registry";
import type { HtmlToPdfRenderer } from "../render/ports";
import { apnxSidecarPath } from "../kindle/apnxWriter";
import { printBookHtmlToPdf, printDocxHtmlToPdf } from "../render/printBook";
import {
  readBookMetadataFromFile,
  setBookCoverInFile,
  writeBookMetadataToFile,
  readBookMetadataFromFileStrict,
  METADATA_WRITABLE_FORMATS,
  type EditableBookMetadata,
} from "../metadata/fileMetadata";
import type { BookFileMetadataFields } from "../metadata/formats";

/** Source formats whose PDF is paginated by Chromium from the book's HTML. */
export const CHROMIUM_PDF_SOURCES: readonly BookFormat[] = ["epub", "html", "txt", "mobi", "azw", "azw3", "prc", "fb2"];

export type ConversionRoute = "docx-layout" | "chromium-html" | "pipeline";

export function conversionRoute(source: BookFormat, target: BookFormat, options?: LyceumConversionOptions): ConversionRoute {
  if (usesNextEngine(source, target, options)) return "pipeline";
  if (target === "pdf" && source === "docx") return "docx-layout";
  if (target === "pdf" && CHROMIUM_PDF_SOURCES.includes(source)) return "chromium-html";
  return "pipeline";
}

/** Does this conversion need a Chromium engine? */
export function conversionNeedsPdfRenderer(source: BookFormat, target: BookFormat, options?: LyceumConversionOptions) {
  return conversionRoute(source, target, options) !== "pipeline";
}

export class ConversionInputError extends Error {}
export class UnsupportedConversionError extends Error {}

export interface ConvertFileRequest {
  inputPath: string;
  outputPath: string;
  sourceFormat?: BookFormat;
  targetFormat?: BookFormat;
  conversionOptions?: LyceumConversionOptions;
  /**
   * Fields that replace the source's metadata in the output. They go into the
   * conversion and are written again into the finished file when its format
   * is writable, so every override lands even where an exporter has no slot.
   */
  metadata?: Partial<BookFileMetadataFields>;
  /** Image file to use as the cover of the output. */
  coverImagePath?: string;
  /** Read the metadata embedded in the input first (default true). */
  readEmbeddedMetadata?: boolean;
  /** Working directory for the intermediate .lyceum package; a temp dir by default. */
  workDir?: string;
  /** Keep the intermediate package (debugging). */
  keepWorkDir?: boolean;
  /** Created on demand, only for conversions that print through Chromium. */
  getPdfRenderer?: () => Promise<HtmlToPdfRenderer>;
  signal?: AbortSignal;
  onProgress?: (progress: number, message: string) => void;
}

export interface ConvertFileResult {
  inputPath: string;
  outputPath: string;
  sourceFormat: BookFormat;
  targetFormat: BookFormat;
  route: ConversionRoute;
  renderer?: string;
  outputBytes: number;
  pageCount?: number;
  workDir?: string;
  importReport?: ImportReport;
  exportReport: ExportReport;
  warnings: string[];
  quality: ReturnType<typeof buildConversionQualityReport>;
  metadata: Partial<LyceumBookMetadata>;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Conversion cancelled", "AbortError");
}

function compact<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== "")) as Partial<T>;
}

function definedFields(fields: Partial<BookFileMetadataFields>): Partial<BookFileMetadataFields> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<BookFileMetadataFields>;
}

/** Book fields that metadata writers understand, from engine metadata. */
export function editableFromBookMetadata(metadata: Partial<LyceumBookMetadata>): EditableBookMetadata {
  return compact({
    title: metadata.title,
    author: metadata.author,
    description: metadata.description,
    isbn: metadata.isbn,
    publisher: metadata.publisher,
    publishDate: metadata.publishDate,
    language: metadata.language,
    identifier: metadata.identifier,
    asin: metadata.asin,
    subject: Array.isArray(metadata.subject) ? metadata.subject.join(", ") : metadata.subject,
    series: metadata.series,
    seriesIndex: metadata.seriesIndex,
    authorSort: metadata.authorSort,
    titleSort: metadata.titleSort,
    rating: metadata.rating,
  });
}

async function pdfPageCount(filePath: string): Promise<number | undefined> {
  try {
    const { PDFDocument } = await import("pdf-lib");
    const document = await PDFDocument.load(await fs.promises.readFile(filePath), { ignoreEncryption: true, updateMetadata: false });
    return document.getPageCount();
  } catch {
    return undefined;
  }
}

export function resolveConversionFormats(request: Pick<ConvertFileRequest, "inputPath" | "outputPath" | "sourceFormat" | "targetFormat">) {
  const sourceFormat = request.sourceFormat ?? inferBookFormatFromPath(request.inputPath);
  const targetFormat = request.targetFormat ?? inferBookFormatFromPath(request.outputPath);
  if (!sourceFormat) throw new UnsupportedConversionError(`Cannot tell the input format from "${path.basename(request.inputPath)}"; pass --from.`);
  if (!targetFormat) throw new UnsupportedConversionError(`Cannot tell the output format from "${path.basename(request.outputPath)}"; pass --to.`);
  return { sourceFormat, targetFormat };
}

/** Input formats the engine imports and output formats it exports. */
export function supportedConversionFormats() {
  const registry = createDefaultConversionRegistry();
  const input: BookFormat[] = registry.listInputFormats();
  const output: BookFormat[] = registry.listOutputFormats();
  // Formats only the new converter knows, when this build has it.
  if (findNextEngine()) {
    const { read, write } = nextEngineCapabilities().formats;
    const add = (list: BookFormat[], known: ReadonlySet<string>, offered: string[]) => {
      for (const format of offered) if (known.has(format) && !list.includes(format as BookFormat)) list.push(format as BookFormat);
    };
    add(input, NEXT_ENGINE_ONLY_SOURCES, read);
    add(output, NEXT_ENGINE_ONLY_OUTPUTS, write);
  }
  return { input, output };
}

export async function convertFile(request: ConvertFileRequest): Promise<ConvertFileResult> {
  const { signal } = request;
  const onProgress = request.onProgress ?? (() => undefined);
  const inputPath = path.resolve(request.inputPath);
  const outputPath = path.resolve(request.outputPath);
  const { sourceFormat, targetFormat } = resolveConversionFormats(request);

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(inputPath);
  } catch {
    throw new ConversionInputError(`Input file not found: ${request.inputPath}`);
  }
  if (!stat.isFile() && sourceFormat !== "lyceum") throw new ConversionInputError(`Input is not a file: ${request.inputPath}`);
  if (inputPath === outputPath) throw new UnsupportedConversionError("Input and output are the same file.");

  const { input, output } = supportedConversionFormats();
  if (!input.includes(sourceFormat)) throw new UnsupportedConversionError(`Input format ${sourceFormat.toUpperCase()} is not supported. Supported: ${input.join(", ")}.`);
  if (!output.includes(targetFormat)) throw new UnsupportedConversionError(`Output format ${targetFormat.toUpperCase()} is not supported. Supported: ${output.join(", ")}.`);
  if (request.coverImagePath && !fs.existsSync(request.coverImagePath)) throw new ConversionInputError(`Cover image not found: ${request.coverImagePath}`);

  const route = conversionRoute(sourceFormat, targetFormat, request.conversionOptions);
  // Write next to the destination and rename at the end, so a failed or
  // interrupted conversion never leaves a truncated file at OUTPUT. HTML keeps
  // its final name because its resource folder is named after it.
  const outputExtension = path.extname(outputPath);
  const finalOutput = outputPath;
  const stagedOutput = targetFormat === "html"
    ? finalOutput
    : path.join(path.dirname(finalOutput), `.${path.basename(finalOutput, outputExtension)}.partial-${process.pid}${outputExtension}`);
  const outputExisted = fs.existsSync(finalOutput);
  const ownWorkDir = !request.workDir;
  const workDir = request.workDir
    ? path.resolve(request.workDir)
    : await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-convert-"));
  await fs.promises.mkdir(workDir, { recursive: true });
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });

  let renderer: HtmlToPdfRenderer | undefined;
  const getRenderer = async () => {
    if (renderer) return renderer;
    if (!request.getPdfRenderer) throw new UnsupportedConversionError(`${sourceFormat.toUpperCase()} -> PDF needs a Chromium engine and none was configured.`);
    renderer = await request.getPdfRenderer();
    return renderer;
  };

  try {
    onProgress(0.01, "Reading metadata");
    const embedded = request.readEmbeddedMetadata === false ? {} : await readBookMetadataFromFile(inputPath, sourceFormat);
    const overrides = request.metadata ?? {};
    const { schemeIdentifiers: _schemeIdentifiers, ...engineOverrides } = overrides;
    const metadata: Partial<LyceumBookMetadata> = {
      ...embedded,
      ...compact(engineOverrides),
    };
    delete (metadata as { schemeIdentifiers?: unknown }).schemeIdentifiers;
    if (!metadata.title) metadata.title = path.basename(inputPath, path.extname(inputPath));

    let pipeline: ConvertViaLyceumResult | undefined;
    let exportReport: ExportReport;
    let pageCount: number | undefined;
    const warnings: string[] = [];
    const conversionOptions = request.conversionOptions ?? {};

    if (route === "docx-layout") {
      const { prepareDocxPrintFile } = await import("../importers/docxImporter");
      const htmlPath = path.join(workDir, "document.html");
      const preparation = await prepareDocxPrintFile(inputPath, htmlPath, (progress, message) => onProgress(progress * 0.6, message || "Preparing document"));
      throwIfAborted(signal);
      onProgress(0.65, "Paginating the document");
      const active = await getRenderer();
      pageCount = await printDocxHtmlToPdf(active, htmlPath, stagedOutput, preparation, signal);
      warnings.push(...preparation.warnings);
      exportReport = {
        outputFormat: "pdf",
        warnings: preparation.warnings,
        stats: { ...preparation.stats, pageCount, renderer: active.kind, fidelityMode: "word-layout" },
      };
    } else if (route === "chromium-html") {
      const htmlPath = path.join(workDir, "print", "book.html");
      pipeline = await convertViaLyceum({
        sourcePath: inputPath,
        sourceFormat,
        targetFormat: "html",
        packageRoot: path.join(workDir, "package.lyceum"),
        outputPath: htmlPath,
        metadata,
        conversionOptions: { ...conversionOptions, htmlIncludeToc: conversionOptions.pdfIncludeToc === true },
        onProgress: (progress, message) => onProgress(progress * 0.7, message),
      });
      throwIfAborted(signal);
      onProgress(0.76, "Paginating HTML in Chromium");
      const active = await getRenderer();
      await printBookHtmlToPdf(active, htmlPath, stagedOutput, conversionOptions, signal);
      pageCount = await pdfPageCount(stagedOutput);
      exportReport = {
        outputFormat: "pdf",
        warnings: [...pipeline.exportReport.warnings],
        stats: { ...pipeline.exportReport.stats, pageCount: pageCount ?? 0, renderer: "chromium", printBackground: true, fidelityMode: "browser-paginated" },
      };
    } else {
      let renderImageAsset: unknown;
      if (sourceFormat === "pdf") {
        const imageDir = path.join(workDir, "pdf-images");
        await fs.promises.mkdir(imageDir, { recursive: true });
        const stagedPdf = path.join(imageDir, "source.pdf");
        await fs.promises.copyFile(inputPath, stagedPdf);
        const { createPdfImageAssetRenderer } = await import("../pdf/imageAssetRenderer");
        renderImageAsset = createPdfImageAssetRenderer(stagedPdf, imageDir);
      }
      pipeline = await convertViaLyceum({
        sourcePath: inputPath,
        sourceFormat,
        targetFormat,
        packageRoot: path.join(workDir, "package.lyceum"),
        outputPath: stagedOutput,
        metadata,
        renderImageAsset,
        conversionOptions,
        onProgress: (progress, message) => onProgress(progress * 0.9, message),
      });
      exportReport = pipeline.exportReport;
      if (targetFormat === "pdf") pageCount = await pdfPageCount(stagedOutput);
    }
    throwIfAborted(signal);

    // Formats whose exporter does not carry every field (PDF from Chromium,
    // Word layout) get the metadata written into the finished file.
    const editable = editableFromBookMetadata(conversionOptions.preserveMetadata === false
      ? { title: metadata.title, language: metadata.language }
      : metadata);
    const hasOverrides = Object.values(overrides).some((value) => value !== undefined);
    if (targetFormat === "pdf") {
      onProgress(0.94, "Writing metadata");
      const written = await writeBookMetadataToFile(stagedOutput, "pdf", { ...editable, ...definedFields(overrides) }, { producer: "Lyceum" });
      if (!written.success && written.error) warnings.push(written.error);
    } else if (hasOverrides && targetFormat !== "kfx" && (METADATA_WRITABLE_FORMATS as readonly string[]).includes(targetFormat)) {
      onProgress(0.94, "Writing metadata");
      const current = await readBookMetadataFromFileStrict(stagedOutput, targetFormat).catch(() => ({}));
      const written = await writeBookMetadataToFile(stagedOutput, targetFormat, { ...current, ...definedFields(overrides) });
      if (!written.success && written.error) warnings.push(written.error);
    }
    if (request.coverImagePath) {
      onProgress(0.96, "Setting the cover");
      const covered = await setBookCoverInFile(stagedOutput, targetFormat, path.resolve(request.coverImagePath), editable);
      if (!covered.success) warnings.push(covered.error || `A cover cannot be embedded in ${targetFormat.toUpperCase()} output.`);
    }

    if (stagedOutput !== finalOutput) {
      await fs.promises.rename(stagedOutput, finalOutput);
      // Kindle page numbers live in a sidecar named after the book file.
      const stagedSidecar = apnxSidecarPath(stagedOutput);
      const finalSidecar = apnxSidecarPath(finalOutput);
      if (fs.existsSync(stagedSidecar)) await fs.promises.rename(stagedSidecar, finalSidecar);
      else if (targetFormat === "azw3" || targetFormat === "mobi") await fs.promises.rm(finalSidecar, { force: true });
    }
    const outputBytes = (await fs.promises.stat(finalOutput)).size;
    onProgress(1, "Done");
    const importReport = pipeline?.importReport;
    const allWarnings = [...new Set([...(importReport?.warnings ?? []), ...exportReport.warnings, ...warnings])];
    const quality = buildConversionQualityReport({
      packageRoot: pipeline?.packageRoot ?? "",
      outputPath,
      importReport: importReport ?? { sourceFormat, contentKinds: [], warnings: [], stats: { packageValidated: false } },
      exportReport,
    });
    return {
      inputPath,
      outputPath,
      sourceFormat,
      targetFormat,
      route,
      renderer: renderer?.description,
      outputBytes,
      pageCount,
      workDir: request.keepWorkDir ? workDir : undefined,
      importReport,
      exportReport,
      warnings: allWarnings,
      quality,
      metadata: editable,
    };
  } catch (error) {
    if (stagedOutput !== finalOutput || !outputExisted) {
      await fs.promises.rm(stagedOutput, { force: true }).catch(() => undefined);
      if (stagedOutput !== finalOutput) await fs.promises.rm(apnxSidecarPath(stagedOutput), { force: true }).catch(() => undefined);
    }
    throw error;
  } finally {
    if (renderer) await renderer.dispose().catch(() => undefined);
    if (ownWorkDir && !request.keepWorkDir) await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
