import fs from "node:fs";
import type {
  BookFormat,
  ExportReport,
  ImportReport,
  LyceumBookMetadata,
  LyceumConversionOptions,
  LyceumPackage,
} from "../schema/types";
import { createDefaultConversionRegistry } from "./registry";
import { inferBookFormatFromPath } from "./formats";

export { inferBookFormatFromPath };
import { validateLyceumPackage } from "../validation/packageValidator";
import { packageHasCover, withDefaultCover } from "../images/defaultCover";
import { splitLargeChapters } from "../structure/splitChapters";
import { forgetFacts } from "../dom/xmlStream";
import { DEFAULT_CONVERSION_OPTIONS } from "./defaults";
import { convertWithNextEngine, nextEngineFallbackWarning, requiresNextEngine, usesNextEngine } from "./nextEngine";
import { countBodyWords, wordLossWarning } from "../epub/htmlSanitizer";
import { optimizePackageImages, resolveImageSettings } from "../images/imageOptimizer";

export interface ConvertViaLyceumOptions {
  sourcePath: string;
  sourceFormat: BookFormat;
  targetFormat: BookFormat;
  packageRoot: string;
  outputPath: string;
  metadata?: Partial<LyceumBookMetadata>;
  renderImageAsset?: unknown;
  conversionOptions?: LyceumConversionOptions;
  onProgress?: (progress: number, message: string) => void;
}

export interface ConvertViaLyceumResult {
  packageRoot: string;
  outputPath: string;
  importReport: ImportReport;
  exportReport: ExportReport;
}

export function listTargetsForSourceFormat(sourceFormat: BookFormat) {
  const registry = createDefaultConversionRegistry();
  const importer = registry.getImporter(sourceFormat);

  if (!importer) {
    return [];
  }

  const probePackage: LyceumPackage = {
    rootPath: "",
    manifest: {
      schemaVersion: 1,
      packageId: "lyceum-probe",
      title: "Probe",
      sourceFormat,
      originalFileName: `probe.${sourceFormat}`,
      primaryContentKind: "textual",
      contentKinds: ["textual"],
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    },
    metadata: {
      title: "Probe",
      language: "und",
    },
    textual: {
      chapters: [],
      spine: [],
      toc: [],
      fulltext: "",
      resources: [],
    },
  };

  return registry
    .listOutputFormats()
    .filter((format) => format !== sourceFormat)
    .map((format) => {
      const exporter = registry.getExporter(format);
      const capability = exporter
        ? exporter.canExport(probePackage)
        : { supported: false, reason: "Exporter nao registrado." };

      return {
        format,
        ...capability,
      };
    });
}

export function preparePackageForExport(pkg: LyceumPackage, options?: LyceumConversionOptions): LyceumPackage {
  if (!options || (
    options.preserveMetadata !== false
    && options.preserveCover !== false
    && options.generateIndex !== false
  )) return pkg;
  const metadata: LyceumBookMetadata = options.preserveMetadata === false
    ? { title: pkg.metadata.title, language: pkg.metadata.language || "und" }
    : { ...pkg.metadata };
  if (options.preserveCover === false) {
    delete metadata.coverResourceId;
    delete metadata.coverHref;
    delete metadata.coverPageHref;
  }
  return {
    ...pkg,
    metadata,
    textual: pkg.textual ? {
      ...pkg.textual,
      toc: options.generateIndex === false ? [] : pkg.textual.toc,
      resources: pkg.textual.resources?.map((resource) => options.preserveCover === false
        ? {
            ...resource,
            properties: resource.properties?.split(/\s+/).filter((property) => property !== "cover-image").join(" ") || undefined,
          }
        : resource),
    } : undefined,
  };
}

export async function convertViaLyceum(options: ConvertViaLyceumOptions): Promise<ConvertViaLyceumResult> {
  if (usesNextEngine(options.sourceFormat, options.targetFormat, options.conversionOptions)) {
    try {
      return await convertWithNextEngine(options);
    } catch (error) {
      if (requiresNextEngine(options.sourceFormat, options.targetFormat)) throw error;
      const result = await runConversion(options);
      result.exportReport.warnings.unshift(`The new converter stopped (${error instanceof Error ? error.message : String(error)}): the classic one was used.`);
      return result;
    } finally {
      forgetFacts();
    }
  }
  try {
    const result = await runConversion(options);
    const fallback = nextEngineFallbackWarning(options.sourceFormat, options.targetFormat, options.conversionOptions);
    if (fallback) result.exportReport.warnings.unshift(fallback);
    return result;
  } finally {
    forgetFacts();
  }
}

async function runConversion(options: ConvertViaLyceumOptions): Promise<ConvertViaLyceumResult> {
  const registry = createDefaultConversionRegistry();
  const importer = registry.getImporter(options.sourceFormat);
  if (!importer) {
    throw new Error(`Importador nao registrado para ${options.sourceFormat.toUpperCase()}.`);
  }

  const exporter = registry.getExporter(options.targetFormat);
  if (!exporter) {
    throw new Error(`Exporter nao registrado para ${options.targetFormat.toUpperCase()}.`);
  }

  fs.mkdirSync(options.packageRoot, { recursive: true });
  const imageSettings = resolveImageSettings(options.conversionOptions);
  // Keep progress monotonic: when images are optimized, import takes 60% and optimization 40%.
  const importShare = imageSettings ? 0.6 : 1;
  const imported = await importer.import({
    sourcePath: options.sourcePath,
    sourceFormat: options.sourceFormat,
    packageRoot: options.packageRoot,
    metadata: options.metadata,
    renderImageAsset: options.renderImageAsset,
    conversionOptions: options.conversionOptions,
    onProgress: options.onProgress
      ? (progress, message) => options.onProgress?.(progress * importShare, message)
      : undefined,
  });
  const pkg = imported.package;
  const packageValidation = validateLyceumPackage(pkg);
  if (!packageValidation.valid) {
    throw new Error(`Pacote .lyceum inconsistente:\n${packageValidation.errors.join("\n")}`);
  }
  imported.report.warnings.push(...packageValidation.warnings);
  imported.report.stats.validatedReferences = packageValidation.stats.checkedReferenceCount;
  imported.report.stats.packageValidated = true;
  let exportPackage = preparePackageForExport(pkg, options.conversionOptions);
  const flowSize = options.conversionOptions?.epubFlowSize ?? DEFAULT_CONVERSION_OPTIONS.epubFlowSize;
  if (options.targetFormat === "epub" && exportPackage.textual && flowSize > 0) {
    // Huge chapter files are slow or refused on readers: split them.
    const split = splitLargeChapters(exportPackage.textual, { maxBytes: flowSize * 1024 });
    if (split.splitChapters > 0) {
      exportPackage = { ...exportPackage, textual: split.textual };
      imported.report.stats.splitChapters = split.splitChapters;
      imported.report.stats.splitFiles = split.addedFiles;
    }
  }
  if (
    ["epub", "azw3", "kfx"].includes(options.targetFormat)
    && options.conversionOptions?.generateCover !== false
    && options.conversionOptions?.preserveCover !== false
    && pkg.manifest.primaryContentKind === "textual"
    && !packageHasCover(exportPackage)
  ) {
    try {
      exportPackage = await withDefaultCover(exportPackage);
      imported.report.stats.generatedCover = true;
    } catch (error) {
      imported.report.warnings.push(`Could not draw a default cover: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (imageSettings) {
    const optimized = await optimizePackageImages(exportPackage, imageSettings, (progress, message) => {
      options.onProgress?.(importShare + progress * (1 - importShare), message);
    });
    exportPackage = optimized.pkg;
    imported.report.warnings.push(...optimized.warnings);
    imported.report.stats.optimizedImageCount = optimized.optimizedCount;
    imported.report.stats.imageBytesBeforeOptimization = optimized.originalBytes;
    imported.report.stats.imageBytesAfterOptimization = optimized.optimizedBytes;
  }
  const capability = exporter.canExport(exportPackage);

  if (!capability.supported) {
    throw new Error(capability.reason || `Nao e possivel exportar para ${options.targetFormat.toUpperCase()}.`);
  }

  const exported = await exporter.export({
    package: exportPackage,
    outputPath: options.outputPath,
    metadata: options.conversionOptions?.preserveMetadata === false
      ? { title: exportPackage.metadata.title, language: exportPackage.metadata.language }
      : options.metadata,
    conversionOptions: options.conversionOptions,
  });

  // Text invariant: a conversion must never lose words silently. Importers
  // that can count their source words report `sourceWordCount`; exporters
  // report the words they wrote as `textWords`.
  const packageWords = (pkg.textual?.chapters ?? []).reduce((sum, chapter) => sum + countBodyWords(chapter.xhtml), 0);
  const sourceWords = Number(imported.report.stats.sourceWordCount);
  if (Number.isFinite(sourceWords) && sourceWords > 0) {
    const loss = wordLossWarning("import", sourceWords, packageWords);
    if (loss) imported.report.warnings.unshift(loss);
  }
  imported.report.stats.packageWordCount = packageWords;
  const outputWords = Number(exported.report.stats.textWords);
  if (Number.isFinite(outputWords) && packageWords > 0) {
    const loss = wordLossWarning(`${options.targetFormat.toUpperCase()} export`, packageWords, outputWords);
    if (loss) exported.report.warnings.unshift(loss);
  }

  return {
    packageRoot: imported.package.rootPath,
    outputPath: exported.outputPath,
    importReport: imported.report,
    exportReport: exported.report,
  };
}
