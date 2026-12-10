/** Metadata flags shared by `lyceum convert` and `lyceum meta`. */
import { normalizeIsbn, type BookFileMetadataFields } from "../../lib/lyceum/metadata/formats";
import { normalizeIdentifierScheme } from "../../lib/lyceum/metadata/formats";
import { UsageError } from "../framework/exitCodes";
import type { OptionSpec, OptionValue } from "../framework/types";

const GROUP = "Metadata";

export const METADATA_OPTION_SPECS: OptionSpec[] = [
  { name: "title", short: "t", type: "string", group: GROUP, valueName: "TITLE", description: "Book title." },
  { name: "authors", short: "a", type: "string", group: GROUP, valueName: "NAMES", aliases: ["author"], description: "Authors, separated by \"&\" (\"Ana Silva & Rui Costa\")." },
  { name: "author-sort", type: "string", group: GROUP, valueName: "TEXT", description: "Sort key of the first author (\"Silva, Ana\")." },
  { name: "title-sort", type: "string", group: GROUP, valueName: "TEXT", description: "Sort key of the title (\"Book, The\")." },
  { name: "comments", short: "c", type: "string", group: GROUP, valueName: "TEXT", aliases: ["description"], description: "Description / blurb." },
  { name: "publisher", short: "p", type: "string", group: GROUP, valueName: "NAME", description: "Publisher." },
  { name: "pubdate", short: "d", type: "string", group: GROUP, valueName: "DATE", aliases: ["date"], description: "Publication date (YYYY, YYYY-MM or YYYY-MM-DD)." },
  { name: "language", short: "l", type: "string", group: GROUP, valueName: "CODE", description: "Language as a BCP 47 / ISO 639 code (en, pt-BR)." },
  { name: "tags", type: "string", group: GROUP, valueName: "A,B", description: "Tags/subjects, comma separated. Replaces the existing tags." },
  { name: "series", short: "s", type: "string", group: GROUP, valueName: "NAME", description: "Series name." },
  { name: "series-index", short: "i", type: "number", min: 0, group: GROUP, valueName: "N", aliases: ["index"], description: "Position in the series (may be fractional, e.g. 2.5)." },
  { name: "rating", short: "r", type: "number", min: 0, max: 5, group: GROUP, valueName: "STARS", description: "Rating from 0 to 5 stars (0 removes it)." },
  { name: "isbn", type: "string", group: GROUP, valueName: "ISBN", description: "ISBN-10 or ISBN-13." },
  { name: "asin", type: "string", group: GROUP, valueName: "ASIN", description: "Amazon identifier (ASIN)." },
  {
    name: "identifier", type: "list", group: GROUP, valueName: "TYPE:VALUE",
    description: "Identifier by scheme, repeatable (isbn:..., amazon:..., google:..., doi:..., uuid:...). An empty value (\"google:\") removes that scheme.",
  },
];

function stringOption(options: Record<string, OptionValue>, name: string): string | undefined {
  const value = options[name];
  return value === undefined ? undefined : String(value).trim();
}

/** Formats a series index without a trailing ".0". */
export function formatSeriesIndex(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/**
 * Metadata fields from the flags that were given. An empty string means
 * "clear this field"; absent flags are absent from the result.
 */
export function metadataFromFlags(options: Record<string, OptionValue>): Partial<BookFileMetadataFields> {
  const fields: Partial<BookFileMetadataFields> = {};
  const assign = <K extends keyof BookFileMetadataFields>(key: K, value: BookFileMetadataFields[K] | undefined) => {
    if (value !== undefined) fields[key] = value;
  };
  assign("title", stringOption(options, "title"));
  const authors = stringOption(options, "authors");
  assign("author", authors === undefined ? undefined : authors.split(/\s*(?:&|;)\s*/).filter(Boolean).join(" & "));
  assign("authorSort", stringOption(options, "author-sort"));
  assign("titleSort", stringOption(options, "title-sort"));
  assign("description", stringOption(options, "comments"));
  assign("publisher", stringOption(options, "publisher"));
  const pubdate = stringOption(options, "pubdate");
  if (pubdate) {
    if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?(?:[T ].*)?$/.test(pubdate) && Number.isNaN(Date.parse(pubdate))) {
      throw new UsageError(`--pubdate expects a date like 2024, 2024-05 or 2024-05-31 (got "${pubdate}").`);
    }
  }
  assign("publishDate", pubdate);
  assign("language", stringOption(options, "language"));
  const tags = stringOption(options, "tags");
  assign("subject", tags === undefined ? undefined : tags.split(/[,;]/).map((tag) => tag.trim()).filter(Boolean).join(", "));
  assign("series", stringOption(options, "series"));
  const index = options["series-index"];
  if (typeof index === "number") fields.seriesIndex = formatSeriesIndex(index);
  const rating = options.rating;
  if (typeof rating === "number") fields.rating = Math.round(rating * 2 * 10) / 10;

  const isbn = stringOption(options, "isbn");
  if (isbn !== undefined) {
    if (isbn && !normalizeIsbn(isbn)) throw new UsageError(`--isbn "${isbn}" is not a valid ISBN-10 or ISBN-13.`);
    fields.isbn = isbn ? normalizeIsbn(isbn) : "";
  }
  assign("asin", stringOption(options, "asin"));

  const identifiers = options.identifier;
  if (Array.isArray(identifiers)) {
    for (const entry of identifiers) {
      const separator = entry.indexOf(":");
      if (separator <= 0) throw new UsageError(`--identifier expects TYPE:VALUE (got "${entry}").`);
      const scheme = normalizeIdentifierScheme(entry.slice(0, separator));
      const value = entry.slice(separator + 1).trim();
      if (scheme === "isbn") {
        if (value && !normalizeIsbn(value)) throw new UsageError(`--identifier isbn:${value} is not a valid ISBN.`);
        fields.isbn = value ? normalizeIsbn(value) : "";
      } else if (scheme === "amazon") fields.asin = value;
      else if (scheme === "uuid" || scheme === "id") fields.identifier = value;
      else fields.schemeIdentifiers = { ...(fields.schemeIdentifiers ?? {}), [scheme]: value };
    }
  }
  return fields;
}
