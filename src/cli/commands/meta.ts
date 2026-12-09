/** `lyceum meta FILE [options]`: read and write the metadata embedded in a book file. */
import fs from "node:fs";
import path from "node:path";
import { inferBookFormatFromPath } from "../../lib/lyceum/conversion/formats";
import {
  COVER_READABLE_FORMATS,
  COVER_WRITABLE_FORMATS,
  METADATA_READABLE_FORMATS,
  METADATA_WRITABLE_FORMATS,
} from "../../lib/lyceum/metadata/capabilities";
import type { EditableBookMetadata } from "../../lib/lyceum/metadata/fileMetadata";
import { readOpfMetadata, type BookFileMetadataFields } from "../../lib/lyceum/metadata/formats";
import { buildOpfDocument, opfCoverHref } from "../../lib/lyceum/metadata/opfDocument";
import type { BookFormat } from "../../lib/lyceum/schema/types";
import { CliError, EXIT } from "../framework/exitCodes";
import type { CommandContext, CommandSpec, OptionSpec, ParsedArgs } from "../framework/types";
import { METADATA_OPTION_SPECS, metadataFromFlags } from "../options/metadataOptions";

type Field = keyof BookFileMetadataFields;

/** Fields each format can store. Anything else given for that format is reported and skipped. */
export const WRITABLE_FIELDS: Record<string, readonly Field[]> = {
  epub: ["title", "author", "authorSort", "titleSort", "description", "publisher", "publishDate", "language", "subject", "series", "seriesIndex", "rating", "isbn", "asin", "identifier", "schemeIdentifiers"],
  pdf: ["title", "author", "authorSort", "titleSort", "description", "publisher", "publishDate", "language", "subject", "series", "seriesIndex", "rating", "isbn", "asin", "identifier"],
  azw3: ["title", "author", "description", "publisher", "publishDate", "language", "subject", "isbn", "asin", "identifier"],
  mobi: ["title", "author", "description", "publisher", "publishDate", "language", "subject", "isbn", "asin", "identifier"],
  azw: ["title", "author", "description", "publisher", "publishDate", "language", "subject", "isbn", "asin", "identifier"],
  prc: ["title", "author", "description", "publisher", "publishDate", "language", "subject", "isbn", "asin", "identifier"],
  cbz: ["title", "author", "description", "publisher", "publishDate", "language", "subject", "series", "seriesIndex", "isbn"],
  docx: ["title", "author", "description", "language", "subject"],
  fb2: ["title", "author", "description", "publisher", "publishDate", "language", "subject", "series", "seriesIndex", "isbn"],
  kfx: ["title", "author", "description", "publisher", "publishDate", "language", "asin"],
};

const FIELD_LABELS: Array<[Field, string]> = [
  ["title", "Title"],
  ["titleSort", "Title sort"],
  ["author", "Author(s)"],
  ["authorSort", "Author sort"],
  ["publisher", "Publisher"],
  ["publishDate", "Published"],
  ["language", "Language"],
  ["subject", "Tags"],
  ["series", "Series"],
  ["seriesIndex", "Series index"],
  ["rating", "Rating"],
  ["isbn", "ISBN"],
  ["asin", "ASIN"],
  ["identifier", "Identifier"],
  ["schemeIdentifiers", "Identifiers"],
  ["description", "Comments"],
];

const META_OWN_OPTIONS: OptionSpec[] = [
  { name: "format", type: "enum", choices: [...METADATA_READABLE_FORMATS], valueName: "FORMAT", group: "File", description: "File format, when the extension does not tell." },
  { name: "cover", type: "string", valueName: "IMAGE", complete: "image", group: "Cover and OPF", description: "Embed IMAGE as the cover (EPUB, AZW3/MOBI, FB2, KFX)." },
  { name: "get-cover", type: "string", valueName: "FILE", complete: "file", group: "Cover and OPF", description: "Save the embedded cover to FILE (PDF and CBZ: first page)." },
  { name: "to-opf", type: "string", valueName: "FILE", complete: "opf", group: "Cover and OPF", description: "Write the metadata (after any changes) to an OPF file; \"-\" prints it." },
  { name: "from-opf", type: "string", valueName: "FILE", complete: "opf", group: "Cover and OPF", description: "Set metadata from an OPF file (and its cover, if it names one). Other flags win over it." },
];

function formatRating(rating: number) {
  const stars = rating / 2;
  return `${Number.isInteger(stars) ? stars : stars.toFixed(1)} of 5`;
}

export function renderMetadataText(fields: EditableBookMetadata, extra: { file: string; format: string; hasCover?: boolean | null }): string {
  const rows: Array<[string, string]> = [];
  for (const [field, label] of FIELD_LABELS) {
    const value = fields[field];
    if (value === undefined || value === "" || (typeof value === "object" && !Object.keys(value).length)) continue;
    if (field === "seriesIndex") continue;
    if (field === "series") rows.push([label, fields.seriesIndex ? `${value} #${fields.seriesIndex}` : String(value)]);
    else if (field === "rating") rows.push([label, formatRating(Number(value))]);
    else if (field === "schemeIdentifiers") rows.push([label, Object.entries(value as Record<string, string>).map(([scheme, id]) => `${scheme}:${id}`).join(", ")]);
    else rows.push([label, String(value)]);
  }
  rows.push(["Format", extra.format.toUpperCase()]);
  if (extra.hasCover !== null && extra.hasCover !== undefined) rows.push(["Cover", extra.hasCover ? "yes" : "no"]);
  const width = Math.max(...rows.map(([label]) => label.length));
  return `${rows.map(([label, value]) => `${label.padEnd(width)} : ${value.replace(/\s*\n\s*/g, " ")}`).join("\n")}\n`;
}

function resolveFormat(file: string, explicit: string | undefined): BookFormat {
  const format = (explicit as BookFormat | undefined) ?? inferBookFormatFromPath(file);
  if (!format) throw new CliError(`Cannot tell the format of "${path.basename(file)}"; pass --format.`, EXIT.UNSUPPORTED);
  if (!(METADATA_READABLE_FORMATS as readonly string[]).includes(format)) {
    throw new CliError(`Reading metadata from ${format.toUpperCase()} is not supported. Supported: ${METADATA_READABLE_FORMATS.join(", ")}.`, EXIT.UNSUPPORTED);
  }
  return format;
}

const UUID_PATTERN = /^(?:urn:uuid:|uuid:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Metadata from an OPF file; its package UUID is not a property of the book and is dropped. */
export function metadataFromOpf(opf: string): Partial<BookFileMetadataFields> {
  const fields = readOpfMetadata(opf);
  if (fields.identifier && UUID_PATTERN.test(fields.identifier)) delete fields.identifier;
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== "")) as Partial<BookFileMetadataFields>;
}

function mediaTypeExtension(mediaType: string) {
  if (/png/i.test(mediaType)) return ".png";
  if (/gif/i.test(mediaType)) return ".gif";
  if (/webp/i.test(mediaType)) return ".webp";
  return ".jpg";
}

async function run(context: CommandContext, args: ParsedArgs): Promise<number> {
  const { io } = context;
  const options = args.options;
  const file = args.positionals.file as string;
  const json = options.json === true;
  const warnings: string[] = [];

  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new CliError(`File not found: ${file}`, EXIT.INPUT);
  try {
    fs.accessSync(file, fs.constants.R_OK);
  } catch {
    throw new CliError(`Cannot read ${file}`, EXIT.INPUT);
  }
  const format = resolveFormat(file, options.format as string | undefined);
  const { readBookCover, readBookMetadataFromFileStrict, setBookCoverInFile, writeBookMetadataToFile } = await import("../../lib/lyceum/metadata/fileMetadata");

  let current: EditableBookMetadata;
  try {
    current = await readBookMetadataFromFileStrict(file, format);
  } catch (error) {
    throw new CliError(`Cannot read metadata from ${path.basename(file)}: ${(error as Error).message}`, EXIT.FAILURE);
  }

  // Changes: OPF first, flags over it.
  let changes: Partial<BookFileMetadataFields> = {};
  let coverImage = options.cover as string | undefined;
  if (typeof options["from-opf"] === "string") {
    const opfPath = options["from-opf"];
    let opf: string;
    try {
      opf = fs.readFileSync(opfPath, "utf8");
    } catch {
      throw new CliError(`OPF file not found: ${opfPath}`, EXIT.INPUT);
    }
    changes = metadataFromOpf(opf);
    const href = opfCoverHref(opf);
    if (href && !coverImage) {
      const candidate = path.resolve(path.dirname(opfPath), decodeURIComponent(href));
      if (fs.existsSync(candidate)) coverImage = candidate;
    }
  }
  changes = { ...changes, ...metadataFromFlags(options) };
  if (coverImage && !fs.existsSync(coverImage)) throw new CliError(`Cover image not found: ${coverImage}`, EXIT.INPUT);

  const changedFields = Object.keys(changes) as Field[];
  const writing = changedFields.length > 0;
  if (writing || coverImage) {
    if (!(METADATA_WRITABLE_FORMATS as readonly string[]).includes(format)) {
      throw new CliError(`${format.toUpperCase()} metadata is read-only in Lyceum.`, EXIT.UNSUPPORTED);
    }
    try {
      fs.accessSync(file, fs.constants.W_OK);
    } catch {
      throw new CliError(`Cannot write ${file}`, EXIT.OUTPUT);
    }
  }

  if (writing) {
    const allowed = new Set(WRITABLE_FIELDS[format] ?? []);
    const skipped = changedFields.filter((field) => !allowed.has(field));
    for (const field of skipped) {
      if (field === "seriesIndex" && skipped.includes("series")) {
        delete changes[field];
        continue;
      }
      warnings.push(`${FIELD_LABELS.find(([key]) => key === field)?.[1] ?? field} cannot be stored in ${format.toUpperCase()} files; ignored.`);
      delete changes[field];
    }
    if (Object.keys(changes).length) {
      const merged: EditableBookMetadata = { ...current, ...changes };
      const result = await writeBookMetadataToFile(file, format, merged);
      if (!result.success) {
        const dependency = /kfxlib|python/i.test(result.error ?? "");
        throw new CliError(result.error || "Could not write metadata.", dependency ? EXIT.DEPENDENCY : EXIT.FAILURE);
      }
      warnings.push(...result.warnings.filter(Boolean));
    }
  }

  if (coverImage) {
    if (!(COVER_WRITABLE_FORMATS as readonly string[]).includes(format)) {
      throw new CliError(`Embedding a cover is not supported for ${format.toUpperCase()}. Supported: ${COVER_WRITABLE_FORMATS.join(", ")}.`, EXIT.UNSUPPORTED);
    }
    const latest = await readBookMetadataFromFileStrict(file, format).catch(() => current);
    const result = await setBookCoverInFile(file, format, path.resolve(coverImage), latest);
    if (!result.success) throw new CliError(result.error || "Could not set the cover.", /kfxlib|python/i.test(result.error ?? "") ? EXIT.DEPENDENCY : EXIT.FAILURE);
    warnings.push(...result.warnings.filter(Boolean));
  }

  const final = writing || coverImage ? await readBookMetadataFromFileStrict(file, format) : current;

  let cover: { data: Buffer; mediaType: string } | null | undefined;
  const coverReadable = (COVER_READABLE_FORMATS as readonly string[]).includes(format);
  const loadCover = async () => {
    if (cover !== undefined) return cover;
    try {
      cover = coverReadable ? await readBookCover(file, format) : null;
    } catch (error) {
      warnings.push(`Could not read the cover: ${(error as Error).message}`);
      cover = null;
    }
    return cover;
  };

  let coverOutput: string | undefined;
  if (typeof options["get-cover"] === "string") {
    if (!coverReadable) throw new CliError(`Extracting a cover is not supported for ${format.toUpperCase()}.`, EXIT.UNSUPPORTED);
    const found = await loadCover();
    if (!found) throw new CliError(`${path.basename(file)} has no cover.`, EXIT.FAILURE);
    coverOutput = options["get-cover"];
    try {
      fs.mkdirSync(path.dirname(path.resolve(coverOutput)), { recursive: true });
      fs.writeFileSync(coverOutput, found.data);
    } catch (error) {
      throw new CliError(`Cannot write ${coverOutput}: ${(error as Error).message}`, EXIT.OUTPUT);
    }
  }

  let opfOutput: string | undefined;
  if (typeof options["to-opf"] === "string") {
    const target = options["to-opf"];
    let coverHref: string | undefined;
    let coverMediaType: string | undefined;
    if (target !== "-") {
      const found = await loadCover();
      if (found && format !== "pdf" && format !== "cbz") {
        coverMediaType = found.mediaType;
        coverHref = `${path.basename(target, path.extname(target))}-cover${mediaTypeExtension(found.mediaType)}`;
        try {
          fs.writeFileSync(path.join(path.dirname(path.resolve(target)), coverHref), found.data);
        } catch (error) {
          throw new CliError(`Cannot write the cover next to ${target}: ${(error as Error).message}`, EXIT.OUTPUT);
        }
      }
    }
    const opf = buildOpfDocument(final, { coverHref, coverMediaType });
    if (target === "-") {
      io.stdout(opf);
      return EXIT.OK;
    }
    try {
      fs.writeFileSync(target, opf);
    } catch (error) {
      throw new CliError(`Cannot write ${target}: ${(error as Error).message}`, EXIT.OUTPUT);
    }
    opfOutput = target;
  }

  const hasCover = coverReadable && format !== "pdf" ? Boolean(await loadCover()) : null;
  if (json) {
    io.stdout(`${JSON.stringify({
      ok: true,
      command: "meta",
      file: path.resolve(file),
      format,
      metadata: final,
      changed: changedFields.filter((field) => (WRITABLE_FIELDS[format] ?? []).includes(field)),
      coverSet: Boolean(coverImage),
      hasCover,
      coverOutput: coverOutput ?? null,
      opfOutput: opfOutput ?? null,
      capabilities: {
        read: true,
        write: (METADATA_WRITABLE_FORMATS as readonly string[]).includes(format),
        writableFields: WRITABLE_FIELDS[format] ?? [],
        coverRead: coverReadable,
        coverWrite: (COVER_WRITABLE_FORMATS as readonly string[]).includes(format),
      },
      warnings,
    }, null, 2)}\n`);
    return EXIT.OK;
  }
  for (const warning of warnings) io.stderr(`warning: ${warning}\n`);
  if (options.quiet !== true) io.stdout(renderMetadataText(final, { file, format, hasCover }));
  return EXIT.OK;
}

export const metaCommand: CommandSpec = {
  name: "meta",
  summary: "Show or change the metadata embedded in a book file.",
  description: [
    "Without options, prints the title, authors, series, identifiers and other fields stored in FILE. With metadata flags, changes those fields in the file itself and prints the result; an empty value (--publisher \"\") clears a field.",
    `Readable formats: ${METADATA_READABLE_FORMATS.join(", ")}. Writable: ${METADATA_WRITABLE_FORMATS.join(", ")} (KFX needs the optional kfxlib bridge). Fields a format cannot store are reported and skipped.`,
  ].join("\n\n"),
  positionals: [{ name: "file", description: "Book file to read or change.", required: true, complete: "book" }],
  options: [...META_OWN_OPTIONS, ...METADATA_OPTION_SPECS],
  examples: [
    { command: "lyceum meta book.epub", description: "Show the metadata." },
    { command: "lyceum meta book.epub --json", description: "Machine-readable metadata, capabilities and cover presence." },
    { command: "lyceum meta book.azw3 --title \"Dom Casmurro\" --authors \"Machado de Assis\" --tags romance,classic", description: "Change fields in place." },
    { command: "lyceum meta book.epub --series Foundation --series-index 2 --rating 4 --identifier google:abc123", description: "Series, rating and an extra identifier." },
    { command: "lyceum meta book.epub --get-cover cover.jpg --to-opf book.opf", description: "Extract the cover and export the metadata as OPF." },
    { command: "lyceum meta book.pdf --from-opf book.opf", description: "Copy metadata from an OPF file into a PDF." },
  ],
  run,
};
