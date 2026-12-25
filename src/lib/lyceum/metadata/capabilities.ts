/** Which book formats the metadata reader/writers support. Pure data. */

/** Formats `readBookMetadataFromFile` understands. */
export const METADATA_READABLE_FORMATS = ["pdf", "epub", "cbz", "azw3", "mobi", "azw", "prc", "docx", "fb2", "kfx"] as const;
/** Formats `writeBookMetadataToFile` can change (KFX needs the optional kfxlib bridge). */
export const METADATA_WRITABLE_FORMATS = ["pdf", "epub", "cbz", "azw3", "mobi", "azw", "prc", "docx", "fb2", "kfx"] as const;
/** Formats `setBookCoverInFile` can embed a cover in. */
export const COVER_WRITABLE_FORMATS = ["epub", "azw3", "mobi", "azw", "prc", "fb2", "kfx"] as const;
/** Formats `readBookCover` can extract a cover from. */
export const COVER_READABLE_FORMATS = ["epub", "azw3", "mobi", "azw", "prc", "fb2", "kfx", "cbz", "docx", "pdf"] as const;

export type MetadataField =
  | "title" | "author" | "description" | "isbn" | "publisher" | "publishDate" | "language"
  | "identifier" | "asin" | "subject" | "series" | "seriesIndex" | "authorSort" | "titleSort" | "rating";

const EVERY_FIELD: readonly MetadataField[] = [
  "title", "author", "description", "isbn", "publisher", "publishDate", "language",
  "identifier", "asin", "subject", "series", "seriesIndex", "authorSort", "titleSort", "rating",
];
const without = (...left: MetadataField[]) => EVERY_FIELD.filter((field) => !left.includes(field));

const MOBI_FIELDS = without("series", "seriesIndex", "authorSort", "titleSort", "rating");
const FIELDS_BY_FORMAT: Record<string, readonly MetadataField[]> = {
  epub: EVERY_FIELD,
  pdf: EVERY_FIELD,
  azw3: MOBI_FIELDS,
  mobi: MOBI_FIELDS,
  azw: MOBI_FIELDS,
  prc: MOBI_FIELDS,
  cbz: without("identifier", "asin", "authorSort", "titleSort", "rating"),
  fb2: without("identifier", "asin", "authorSort", "titleSort", "rating"),
  docx: ["title", "author", "description", "subject", "language"],
  kfx: ["title", "author", "description", "publisher", "publishDate", "language", "asin"],
};

/** Fields that travel inside a file of this format; the others stay in Lyceum. */
export function fieldsStoredInFile(fileType: string | null | undefined): readonly MetadataField[] {
  return FIELDS_BY_FORMAT[(fileType ?? "").toLowerCase()] ?? [];
}
