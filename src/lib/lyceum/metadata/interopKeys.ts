/**
 * Interoperability keys for series, sort and rating metadata.
 *
 * EPUB 2 has no standard series or sort fields, so a widely deployed legacy
 * convention stores them as OPF `<meta name="prefix:key" content="…"/>`
 * entries, and PDF files carry the same values in a dedicated XMP namespace.
 * Millions of existing books use these exact names: Lyceum reads them and
 * writes them so other readers and managers keep seeing the values.
 *
 * Every literal of the convention lives in this module; other code imports the
 * constants below instead of spelling the names out. Pure constants: no Node or
 * DOM imports, so desktop, worker and mobile code can all use it.
 */

/** Prefix of the legacy OPF `<meta name>` keys. */
export const LEGACY_META_PREFIX = "calibre";

/** OPF `<meta name>` keys (EPUB 2 style, also honoured in EPUB 3). */
export const LEGACY_SERIES_META = `${LEGACY_META_PREFIX}:series`;
export const LEGACY_SERIES_INDEX_META = `${LEGACY_META_PREFIX}:series_index`;
export const LEGACY_AUTHOR_SORT_META = `${LEGACY_META_PREFIX}:author_sort`;
export const LEGACY_TITLE_SORT_META = `${LEGACY_META_PREFIX}:title_sort`;
export const LEGACY_RATING_META = `${LEGACY_META_PREFIX}:rating`;
export const LEGACY_TIMESTAMP_META = `${LEGACY_META_PREFIX}:timestamp`;

/** All legacy OPF keys Lyceum understands, for iteration and filtering. */
export const LEGACY_OPF_META_KEYS = [
  LEGACY_SERIES_META,
  LEGACY_SERIES_INDEX_META,
  LEGACY_AUTHOR_SORT_META,
  LEGACY_TITLE_SORT_META,
  LEGACY_RATING_META,
  LEGACY_TIMESTAMP_META,
] as const;

/** True for any `<meta name>` that belongs to the legacy convention. */
export function isLegacyMetaName(name: string | null | undefined): boolean {
  return Boolean(name && name.startsWith(`${LEGACY_META_PREFIX}:`));
}

/** XMP namespaces (PDF): series/sort properties and the nested series index. */
export const LEGACY_XMP_PREFIX = "calibre";
export const LEGACY_XMP_NAMESPACE = "http://calibre-ebook.com/xmp-namespace";
export const LEGACY_XMP_SERIES_INDEX_PREFIX = "calibreSI";
export const LEGACY_XMP_SERIES_INDEX_NAMESPACE = "http://calibre-ebook.com/xmp-namespace-series-index";

/** Qualified XMP element names, using the prefixes declared above. */
export const LEGACY_XMP_SERIES = `${LEGACY_XMP_PREFIX}:series`;
export const LEGACY_XMP_SERIES_INDEX = `${LEGACY_XMP_SERIES_INDEX_PREFIX}:series_index`;
export const LEGACY_XMP_AUTHOR_SORT = `${LEGACY_XMP_PREFIX}:author_sort`;
export const LEGACY_XMP_TITLE_SORT = `${LEGACY_XMP_PREFIX}:title_sort`;
export const LEGACY_XMP_RATING = `${LEGACY_XMP_PREFIX}:rating`;
export const LEGACY_XMP_TIMESTAMP = `${LEGACY_XMP_PREFIX}:timestamp`;

/** `xmlns` declarations for an rdf:Description that uses the legacy properties. */
export const LEGACY_XMP_NAMESPACE_DECLARATIONS =
  `xmlns:${LEGACY_XMP_PREFIX}="${LEGACY_XMP_NAMESPACE}"\n      xmlns:${LEGACY_XMP_SERIES_INDEX_PREFIX}="${LEGACY_XMP_SERIES_INDEX_NAMESPACE}"`;
