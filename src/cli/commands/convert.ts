/** `lyceum convert INPUT OUTPUT [options]` */
import fs from "node:fs";
import path from "node:path";
import type { ConvertFileResult } from "../../lib/lyceum/headless/convertFile";
import {
  CONVERSION_PROFILE_IDS,
  DEFAULT_CONVERSION_OPTIONS,
  conversionOptionsForProfile,
  type ConversionProfileId,
} from "../../lib/lyceum/conversion/defaults";
import { inferBookFormatFromPath } from "../../lib/lyceum/conversion/formats";
import { LyceumImportError, parseImportErrorCode } from "../../lib/lyceum/importers/importErrors";
import { PdfRendererUnavailableError } from "../../lib/lyceum/render/ports";
import { createPdfRenderer, resolvePdfEngine, type PdfEngineChoice } from "../../lib/lyceum/render/selectRenderer";
import type { BookFormat, LyceumConversionOptions } from "../../lib/lyceum/schema/types";
import { CliError, EXIT, UsageError } from "../framework/exitCodes";
import { createProgressReporter } from "../framework/progress";
import { optionDescription, optionSignature, wrap } from "../framework/help";
import type { CommandContext, CommandSpec, OptionSpec, OptionValue, ParsedArgs } from "../framework/types";
import {
  CONVERSION_FLAG_LIST,
  conversionOptionSpecs,
  conversionOptionsFromFlags,
  flagApplies,
} from "../options/conversionOptions";
import { ENGINE_OPTION_SPECS } from "../options/engineOptions";
import { METADATA_OPTION_SPECS, metadataFromFlags } from "../options/metadataOptions";
import { builtElectronEntry, developmentElectronBinary } from "../runtime";

const ALL_FORMATS: BookFormat[] = ["epub", "pdf", "docx", "html", "cbz", "cbr", "mobi", "azw", "azw3", "azw4", "kfx", "prc", "txt", "fb2", "lyceum"];

/** Read, but written only with outside tools: not offered. */
const OUTPUT_FORMATS = ALL_FORMATS.filter((format) => format !== "kfx");

const CONVERT_OWN_OPTIONS: OptionSpec[] = [
  { name: "from", type: "enum", choices: ALL_FORMATS, valueName: "FORMAT", group: "Input and output", description: "Input format, when the extension does not tell." },
  { name: "to", type: "enum", choices: OUTPUT_FORMATS, valueName: "FORMAT", group: "Input and output", description: "Output format, when the extension does not tell." },
  { name: "list-options", type: "boolean", group: "Input and output", description: "List the options that affect this conversion (from INPUT/OUTPUT or --from/--to) and exit." },
  { name: "list-formats", type: "boolean", group: "Input and output", description: "List supported input and output formats and exit." },
  { name: "no-clobber", short: "n", type: "boolean", group: "Input and output", description: "Fail instead of overwriting an existing OUTPUT." },
  {
    name: "profile", type: "enum", choices: CONVERSION_PROFILE_IDS, valueName: "NAME", group: "Input and output", defaultText: "ereader",
    description: "Option preset, as in the conversion dialog: ereader (defaults), light (no TOC, reflow) or compatible (fixed layout from PDF).",
  },
  { name: "recipe", type: "string", valueName: "FILE", complete: "file", group: "Input and output", description: "Load options from a JSON recipe (as written by --save-recipe). Flags given on the command line win." },
  { name: "options-json", type: "string", valueName: "JSON", group: "Input and output", description: "Engine options as a JSON object (the keys --save-recipe writes under \"options\"), for scripts. Applied over --recipe; flags still win." },
  { name: "save-recipe", type: "string", valueName: "FILE", complete: "file", group: "Input and output", description: "Write the effective options of this conversion to a JSON recipe." },
  { name: "cover", type: "string", valueName: "IMAGE", complete: "image", group: "Metadata", description: "Image to use as the cover of the output (EPUB, AZW3/MOBI, FB2)." },
  { name: "work-dir", type: "string", valueName: "DIR", complete: "directory", group: "Debugging", description: "Keep the intermediate .lyceum package and print HTML in DIR." },
];

export const RECIPE_VERSION = 1;

export interface ConversionRecipe {
  lyceumRecipe: number;
  profile?: ConversionProfileId;
  options: LyceumConversionOptions;
}

function readRecipe(file: string): ConversionRecipe {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    throw new CliError(`Recipe not found: ${file}`, EXIT.INPUT);
  }
  return parseRecipe(raw, `Recipe ${file}`);
}

/**
 * A recipe from JSON text. `--options-json` passes the bare options object;
 * a recipe file wraps it as {"options": {...}}.
 */
export function parseRecipe(raw: string, label: string, bareOptions = false): ConversionRecipe {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new UsageError(`${label} is not valid JSON: ${(error as Error).message}`);
  }
  const recipe = (bareOptions ? { options: parsed } : parsed) as Partial<ConversionRecipe>;
  if (!recipe || typeof recipe !== "object" || typeof recipe.options !== "object" || recipe.options === null || Array.isArray(recipe.options)) {
    throw new UsageError(`${label} must be ${bareOptions ? "a JSON object of engine options" : `an object with an "options" object`}.`);
  }
  const known = new Set(CONVERSION_FLAG_LIST.map((entry) => entry.key as string));
  const unknown = Object.keys(recipe.options).filter((key) => !known.has(key));
  if (unknown.length) throw new UsageError(`${label} has unknown options: ${unknown.join(", ")}.`);
  if (recipe.profile !== undefined && !CONVERSION_PROFILE_IDS.includes(recipe.profile)) {
    throw new UsageError(`${label} has an unknown profile "${String(recipe.profile)}".`);
  }
  return { lyceumRecipe: Number(recipe.lyceumRecipe) || RECIPE_VERSION, profile: recipe.profile, options: recipe.options };
}

const IMAGE_CUSTOM_FLAGS: Array<keyof LyceumConversionOptions> = ["imageMaxWidth", "imageMaxHeight", "imageQuality"];

/**
 * Effective engine options: profile defaults, then the recipe, then flags.
 * Image size defaults are not applied implicitly (a device preset keeps its
 * own sizes); giving a size without a preset selects the custom preset.
 */
export function resolveConversionOptions(options: Record<string, OptionValue>, recipe?: ConversionRecipe): { profile: ConversionProfileId; options: LyceumConversionOptions } {
  const profile = (options.profile as ConversionProfileId | undefined) ?? recipe?.profile ?? "ereader";
  const base: LyceumConversionOptions = { ...conversionOptionsForProfile(profile) };
  for (const key of IMAGE_CUSTOM_FLAGS) delete base[key];
  const fromFlags = conversionOptionsFromFlags(options);
  const merged: LyceumConversionOptions = { ...base, ...(recipe?.options ?? {}), ...fromFlags };
  const explicitPreset = fromFlags.imagePreset ?? recipe?.options.imagePreset;
  if (!explicitPreset && IMAGE_CUSTOM_FLAGS.some((key) => fromFlags[key] !== undefined || recipe?.options[key] !== undefined)) {
    merged.imagePreset = "custom";
  }
  return { profile, options: merged };
}

function formatValue(value: unknown) {
  if (typeof value === "boolean") return value ? "on" : "off";
  return value === undefined ? "-" : String(value);
}

export function renderOptionList(source: BookFormat | null, target: BookFormat | null): string {
  const scope = `${source ? source.toUpperCase() : "any input"} -> ${target ? target.toUpperCase() : "any output"}`;
  const lines = [`Options that affect ${scope}:`];
  const groups = new Map<string, typeof CONVERSION_FLAG_LIST>();
  for (const entry of CONVERSION_FLAG_LIST.filter((item) => flagApplies(item, source, target))) {
    const title = entry.spec.group ?? "Options";
    groups.set(title, [...(groups.get(title) ?? []), entry]);
  }
  for (const [title, entries] of groups) {
    lines.push("", `${title}:`);
    for (const entry of entries) {
      lines.push(`  ${optionSignature(entry.spec)}`);
      lines.push(...wrap(optionDescription({ ...entry.spec, defaultText: undefined }), 92, "      "));
      lines.push(`      Default: ${formatValue((DEFAULT_CONVERSION_OPTIONS as LyceumConversionOptions)[entry.key] ?? entry.spec.defaultText)}${entry.pending ? `. Note: ${entry.pending}.` : ""}`);
    }
  }
  lines.push("", "Metadata options (--title, --authors, --series, --cover ...) apply to every conversion; see \"lyceum convert --help\".");
  return `${lines.join("\n")}\n`;
}

/** The conversion engine is loaded only when a conversion runs: help, lists and completion stay fast. */
function loadEngine() {
  return import("../../lib/lyceum/headless/convertFile");
}

type Engine = Awaited<ReturnType<typeof loadEngine>>;

function classify(error: unknown, engine?: Engine): CliError {
  if (error instanceof CliError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (engine && error instanceof engine.ConversionInputError) return new CliError(message, EXIT.INPUT);
  if (engine && error instanceof engine.UnsupportedConversionError) return new CliError(message, EXIT.UNSUPPORTED);
  if (error instanceof PdfRendererUnavailableError) return new CliError(message, EXIT.DEPENDENCY, { tried: error.tried });
  const importCode = error instanceof LyceumImportError ? error.code : parseImportErrorCode(error);
  if (importCode) {
    const clean = message.replace(/\[lyceum:[a-z-]+\]\s*/, "");
    if (importCode === "rar-extractor-missing") return new CliError(clean, EXIT.DEPENDENCY, { importError: importCode });
    if (importCode === "drm" || importCode === "kfx" || importCode === "print-replica" || importCode === "unsupported-compression") {
      return new CliError(clean, EXIT.UNSUPPORTED, { importError: importCode });
    }
    return new CliError(clean, EXIT.FAILURE, { importError: importCode });
  }
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EROFS" || code === "ENOSPC" || code === "EISDIR") return new CliError(message, EXIT.OUTPUT);
  if (/kindle previewer|python|kfxlib/i.test(message)) return new CliError(message, EXIT.DEPENDENCY);
  return new CliError(message, EXIT.FAILURE);
}

export function conversionJson(result: ConvertFileResult, extra: { durationMs: number; profile: string; options: LyceumConversionOptions }) {
  return {
    ok: true,
    command: "convert",
    input: result.inputPath,
    output: result.outputPath,
    sourceFormat: result.sourceFormat,
    targetFormat: result.targetFormat,
    route: result.route,
    renderer: result.renderer ?? null,
    outputBytes: result.outputBytes,
    pageCount: result.pageCount ?? null,
    durationMs: extra.durationMs,
    profile: extra.profile,
    options: extra.options,
    metadata: result.metadata,
    warnings: result.warnings,
    quality: result.quality,
    importReport: result.importReport ?? null,
    exportReport: result.exportReport,
    workDir: result.workDir ?? null,
  };
}

async function run(context: CommandContext, args: ParsedArgs): Promise<number> {
  const { io } = context;
  const options = args.options;
  const input = args.positionals.input as string | undefined;
  const output = args.positionals.output as string | undefined;
  const json = options.json === true;

  if (options["list-formats"]) {
    const supported = (await loadEngine()).supportedConversionFormats();
    const formats = { ...supported, output: supported.output.filter((format) => format !== "kfx") };
    if (json) io.stdout(`${JSON.stringify({ ok: true, command: "convert", formats }, null, 2)}\n`);
    else io.stdout(`Input formats:  ${formats.input.join(", ")}\nOutput formats: ${formats.output.join(", ")}\n`);
    return EXIT.OK;
  }
  if (options["list-options"]) {
    const source = (options.from as BookFormat | undefined) ?? (input ? inferBookFormatFromPath(input) : null);
    const target = (options.to as BookFormat | undefined) ?? (output ? inferBookFormatFromPath(output) : null);
    if (json) {
      io.stdout(`${JSON.stringify({
        ok: true,
        command: "convert",
        sourceFormat: source,
        targetFormat: target,
        options: CONVERSION_FLAG_LIST.filter((entry) => flagApplies(entry, source, target)).map((entry) => ({
          flag: `--${entry.spec.name}`,
          key: entry.key,
          type: entry.spec.type,
          choices: entry.spec.choices ?? null,
          min: entry.spec.min ?? null,
          max: entry.spec.max ?? null,
          default: (DEFAULT_CONVERSION_OPTIONS as LyceumConversionOptions)[entry.key] ?? entry.spec.defaultText ?? null,
          description: entry.spec.description,
          pending: entry.pending ?? null,
        })),
      }, null, 2)}\n`);
    } else io.stdout(renderOptionList(source, target));
    return EXIT.OK;
  }
  if (!input || !output) throw new UsageError(`convert needs INPUT and OUTPUT. See "lyceum convert --help".`);

  if (!options.to && inferBookFormatFromPath(output) === "kfx") throw new UsageError("KFX is not an output format. Use AZW3 for Kindle.");

  const engineModule = await loadEngine();
  const { conversionNeedsPdfRenderer, convertFile, resolveConversionFormats } = engineModule;
  let recipe = typeof options.recipe === "string" ? readRecipe(options.recipe) : undefined;
  if (typeof options["options-json"] === "string") {
    const inline = parseRecipe(options["options-json"], "--options-json", true);
    recipe = { lyceumRecipe: RECIPE_VERSION, profile: recipe?.profile, options: { ...(recipe?.options ?? {}), ...inline.options } };
  }
  const resolved = resolveConversionOptions(options, recipe);
  const formats = (() => {
    try {
      return resolveConversionFormats({ inputPath: input, outputPath: output, sourceFormat: options.from as BookFormat | undefined, targetFormat: options.to as BookFormat | undefined });
    } catch (error) {
      throw classify(error, engineModule);
    }
  })();
  if (!fs.existsSync(input)) throw new CliError(`Input file not found: ${input}`, EXIT.INPUT);
  if (options["no-clobber"] && fs.existsSync(output)) throw new CliError(`Output exists and --no-clobber was given: ${output}`, EXIT.OUTPUT);
  if (typeof options["save-recipe"] === "string") {
    const recipeOut: ConversionRecipe = { lyceumRecipe: RECIPE_VERSION, profile: resolved.profile, options: resolved.options };
    try {
      fs.writeFileSync(options["save-recipe"], `${JSON.stringify(recipeOut, null, 2)}\n`);
    } catch (error) {
      throw new CliError(`Cannot write recipe: ${(error as Error).message}`, EXIT.OUTPUT);
    }
  }

  // Fail fast, before importing anything, when PDF output has no engine.
  const engineRequest = {
    engine: (options["pdf-engine"] as PdfEngineChoice | undefined) ?? "auto",
    chromePath: options["chrome-path"] as string | undefined,
    electronPath: options["electron-path"] as string | undefined,
    appEntry: builtElectronEntry(),
    devElectronBinary: developmentElectronBinary(),
    offline: options["allow-network"] !== true,
  };
  let engine: ReturnType<typeof resolvePdfEngine> | undefined;
  if (conversionNeedsPdfRenderer(formats.sourceFormat, formats.targetFormat, resolved.options)) {
    try {
      engine = resolvePdfEngine(engineRequest);
    } catch (error) {
      throw classify(error);
    }
  }

  const progress = createProgressReporter(io, !json && options.quiet !== true);
  const started = Date.now();
  let result: ConvertFileResult;
  try {
    result = await convertFile({
      inputPath: input,
      outputPath: output,
      sourceFormat: formats.sourceFormat,
      targetFormat: formats.targetFormat,
      conversionOptions: resolved.options,
      metadata: metadataFromFlags(options),
      coverImagePath: options.cover as string | undefined,
      workDir: options["work-dir"] as string | undefined,
      keepWorkDir: typeof options["work-dir"] === "string",
      getPdfRenderer: engine ? () => createPdfRenderer(engine!, engineRequest) : undefined,
      signal: context.signal,
      onProgress: (fraction, message) => progress.update(fraction, message),
    });
  } catch (error) {
    progress.done();
    if (context.signal.aborted) throw error;
    throw classify(error, engineModule);
  } finally {
    progress.done();
  }

  const durationMs = Date.now() - started;
  if (json) {
    io.stdout(`${JSON.stringify(conversionJson(result, { durationMs, profile: resolved.profile, options: resolved.options }), null, 2)}\n`);
  } else if (options.quiet !== true) {
    for (const warning of result.warnings) io.stderr(`warning: ${warning}\n`);
    const size = result.outputBytes >= 1024 * 1024 ? `${(result.outputBytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(result.outputBytes / 1024))} KB`;
    io.stdout(`${path.relative(io.cwd, result.outputPath) || result.outputPath} (${result.targetFormat.toUpperCase()}, ${size}${result.pageCount ? `, ${result.pageCount} pages` : ""}) in ${(durationMs / 1000).toFixed(1)} s\n`);
  }
  return EXIT.OK;
}

export const convertCommand: CommandSpec = {
  name: "convert",
  summary: "Convert an ebook or document to another format.",
  description: [
    "Formats are taken from the file extensions (override with --from/--to). Supported input: EPUB, PDF, DOCX, HTML, TXT, FB2, CBZ, CBR, MOBI, AZW, AZW3, PRC. Output: EPUB, PDF, AZW3, HTML, TXT and the .lyceum package.",
    "Metadata embedded in the input is carried over; metadata flags replace individual fields and are written into the finished file. Defaults match the desktop conversion dialog, so the same input gives the same output.",
    "PDF output from reflowable books and Word documents is paginated by Chromium: the CLI uses the Electron runtime bundled with Lyceum when available, otherwise a system Chrome/Chromium (see --pdf-engine). Progress goes to stderr; --json prints a machine-readable report on stdout.",
  ].join("\n\n"),
  positionals: [
    { name: "input", description: "Book or document to convert.", complete: "book" },
    { name: "output", description: "Output file; its extension selects the format.", complete: "file" },
  ],
  options: [...CONVERT_OWN_OPTIONS, ...METADATA_OPTION_SPECS, ...conversionOptionSpecs(), ...ENGINE_OPTION_SPECS],
  examples: [
    { command: "lyceum convert book.epub book.azw3 --kindle-profile modern-kindle", description: "EPUB to Kindle AZW3 for a recent Kindle." },
    { command: "lyceum convert notes.docx notes.pdf", description: "Word document to PDF keeping its page layout." },
    { command: "lyceum convert book.epub book.pdf --pdf-page-size A5 --pdf-font-size 12 --pdf-include-toc", description: "EPUB to an A5 PDF with a table of contents." },
    { command: "lyceum convert in.epub out.epub --title \"New title\" --series Saga --series-index 2 --cover cover.jpg", description: "Re-package an EPUB with new metadata and cover." },
    { command: "lyceum convert scan.pdf scan.epub --epub-layout fixed-layout --json", description: "PDF to fixed-layout EPUB with a JSON report." },
    { command: "lyceum convert --list-options --from epub --to pdf", description: "Show the options that matter for EPUB to PDF." },
  ],
  run,
};
