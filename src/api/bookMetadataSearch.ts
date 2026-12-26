import { joinPeople, joinTags } from "../core/library/valueLists";
import { displayName, sortName, sortTitle } from "../core/library/naming";
import { EXTRA_CATALOGS } from "./bookCatalogs";
import { rankCandidates } from "./metadataSuggestions";

export const METADATA_SOURCES = [
  "openlibrary", "google", "apple", "brasil", "wikidata", "loc", "bnf", "dnb", "archive", "crossref", "anilist",
] as const;
export type MetadataSearchSource = (typeof METADATA_SOURCES)[number];
export type MetadataSearchField = "title" | "author" | "isbn";
export type MetadataSearchScope = MetadataSearchSource | "all";

export interface BookMetadataCandidate {
  id: string;
  source: MetadataSearchSource;
  sourceLabel: string;
  title: string;
  subtitle?: string;
  translator?: string;
  series?: string;
  seriesIndex?: string;
  authors: string[];
  publisher?: string;
  publishedDate?: string;
  language?: string;
  isbn10?: string;
  isbn13?: string;
  pageCount?: number;
  categories: string[];
  description?: string;
  thumbnailUrl?: string;
  externalUrl?: string;
}

export interface BookMetadataSearchResponse {
  results: BookMetadataCandidate[];
  warnings: string[];
}

export const SOURCE_LABELS: Record<MetadataSearchSource, string> = {
  openlibrary: "Open Library",
  google: "Google Books",
  loc: "Library of Congress",
  apple: "Apple Books",
  brasil: "BrasilAPI (CBL)",
  wikidata: "Wikidata",
  bnf: "Bibliothèque nationale de France",
  dnb: "Deutsche Nationalbibliothek",
  archive: "Internet Archive",
  crossref: "Crossref",
  anilist: "AniList",
};

function cleanText(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.replace(/\s+/g, " ").trim();
    return trimmed || undefined;
  }
  return undefined;
}

function cleanArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(cleanText)
    .filter((item): item is string => Boolean(item));
}

function uniq(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

function normalizeLanguage(value: unknown): string | undefined {
  if (Array.isArray(value)) return normalizeLanguage(value[0]);
  const text = cleanText(value);
  if (!text) return undefined;
  const lower = text.toLowerCase();
  if (lower === "por" || lower === "portuguese") return "pt-BR";
  if (lower === "eng" || lower === "english") return "en";
  if (lower === "spa" || lower === "spanish") return "es";
  if (lower === "fre" || lower === "fra" || lower === "french") return "fr";
  return text;
}

function normalizeIsbn(value: unknown) {
  const items = cleanArray(value).map((item) => item.replace(/[^0-9Xx]/g, "").toUpperCase());
  return {
    isbn10: items.find((item) => item.length === 10),
    isbn13: items.find((item) => item.length === 13),
  };
}

function secureImageUrl(value: unknown): string | undefined {
  const text = cleanText(value);
  if (!text) return undefined;
  return text.startsWith("http://") ? `https://${text.slice(7)}` : text;
}

function buildOpenLibraryUrl(query: string, field: MetadataSearchField, limit: number) {
  const params = new URLSearchParams({
    limit: String(limit),
    fields: [
      "key",
      "title",
      "subtitle",
      "author_name",
      "cover_i",
      "first_publish_year",
      "publish_date",
      "language",
      "isbn",
      "publisher",
      "subject",
      "number_of_pages_median",
    ].join(","),
  });
  params.set(field === "isbn" ? "isbn" : field === "author" ? "author" : "title", query);
  return `https://openlibrary.org/search.json?${params.toString()}`;
}

/** Papers and manga: asked only by name, or they bury the books. */
const SPECIAL_SOURCES = new Set<MetadataSearchSource>(["crossref", "anilist"]);
/** With every source at once, a slow library does not hold the others. */
const SHARED_TIMEOUT_MS = 8_000;
const SOURCE_TIMEOUT_MS = 25_000;

export interface MetadataSearchOptions { googleBooksKey?: string; timeoutMs?: number }

/** Fields read from an OpenLibrary search "doc" (all optional, validated on use). */
interface OpenLibraryDoc {
  key?: string;
  title?: unknown;
  subtitle?: unknown;
  isbn?: unknown;
  cover_i?: unknown;
  publish_date?: unknown[];
  first_publish_year?: number;
  author_name?: unknown;
  publisher?: unknown[];
  language?: unknown;
  number_of_pages_median?: unknown;
  subject?: unknown;
}

/** Fields read from a Google Books volume. */
interface GoogleBooksVolume {
  id?: string;
  volumeInfo?: {
    title?: unknown;
    subtitle?: unknown;
    authors?: unknown;
    publisher?: unknown;
    publishedDate?: unknown;
    language?: unknown;
    industryIdentifiers?: Array<{ identifier?: unknown }>;
    pageCount?: unknown;
    categories?: unknown;
    description?: unknown;
    imageLinks?: Record<string, unknown>;
    infoLink?: unknown;
  };
}

function mapOpenLibraryBook(book: OpenLibraryDoc): BookMetadataCandidate | null {
  const title = cleanText(book.title);
  if (!title) return null;
  const isbns = normalizeIsbn(book.isbn);
  const coverId = typeof book.cover_i === "number" ? book.cover_i : undefined;
  // The record is of the work: with several editions, the lists are of all of them.
  const only = (values: unknown) => (Array.isArray(values) && values.length === 1 ? values[0] : undefined);
  const publishedDate = cleanText(only(book.publish_date)) || cleanText(book.first_publish_year?.toString());
  return {
    id: `openlibrary:${book.key || title}`,
    source: "openlibrary",
    sourceLabel: SOURCE_LABELS.openlibrary,
    title,
    subtitle: cleanText(book.subtitle),
    authors: cleanArray(book.author_name),
    publisher: cleanText(only(book.publisher)),
    publishedDate,
    language: normalizeLanguage(only(book.language)),
    isbn10: isbns.isbn10,
    isbn13: isbns.isbn13,
    pageCount: typeof book.number_of_pages_median === "number" ? book.number_of_pages_median : undefined,
    categories: cleanArray(book.subject).slice(0, 6),
    thumbnailUrl: coverId
      ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`
      : isbns.isbn13
        ? `https://covers.openlibrary.org/b/isbn/${isbns.isbn13}-L.jpg`
        : undefined,
    externalUrl: book.key ? `https://openlibrary.org${book.key}` : undefined,
  };
}

/** One edition, as the books API of Open Library gives it. */
interface OpenLibraryEdition {
  key?: string;
  url?: string;
  title?: unknown;
  subtitle?: unknown;
  authors?: Array<{ name?: unknown }>;
  publishers?: Array<{ name?: unknown }>;
  subjects?: Array<{ name?: unknown }>;
  publish_date?: unknown;
  number_of_pages?: unknown;
  cover?: { large?: unknown };
}

function mapOpenLibraryEdition(edition: OpenLibraryEdition, isbn: string): BookMetadataCandidate | null {
  const title = cleanText(edition.title);
  if (!title) return null;
  const names = (items: Array<{ name?: unknown }> | undefined) => cleanArray(items?.map((item) => item.name));
  return {
    id: `openlibrary:${edition.key || isbn}`,
    source: "openlibrary",
    sourceLabel: SOURCE_LABELS.openlibrary,
    title,
    subtitle: cleanText(edition.subtitle),
    authors: names(edition.authors),
    publisher: names(edition.publishers)[0],
    publishedDate: cleanText(edition.publish_date),
    ...normalizeIsbn([isbn]),
    pageCount: typeof edition.number_of_pages === "number" ? edition.number_of_pages : undefined,
    categories: names(edition.subjects).slice(0, 6),
    thumbnailUrl: secureImageUrl(edition.cover?.large),
    externalUrl: cleanText(edition.url),
  };
}

function buildGoogleBooksUrl(query: string, field: MetadataSearchField, limit: number, key?: string) {
  const searchQuery = field === "isbn"
    ? `isbn:${query}`
    : field === "author"
      ? `inauthor:${query}`
      : `intitle:${query}`;
  const params = new URLSearchParams({
    q: searchQuery,
    maxResults: String(Math.min(limit, 40)),
    printType: "books",
    ...(key ? { key } : {}),
  });
  return `https://www.googleapis.com/books/v1/volumes?${params.toString()}`;
}

function mapGoogleBook(item: GoogleBooksVolume): BookMetadataCandidate | null {
  const info: NonNullable<GoogleBooksVolume["volumeInfo"]> = item.volumeInfo || {};
  const title = cleanText(info.title);
  if (!title) return null;
  const identifiers = Array.isArray(info.industryIdentifiers)
    ? info.industryIdentifiers.map((entry) => entry?.identifier)
    : [];
  const isbns = normalizeIsbn(identifiers);
  const imageLinks: Record<string, unknown> = info.imageLinks || {};
  return {
    id: `google:${item.id || title}`,
    source: "google",
    sourceLabel: SOURCE_LABELS.google,
    title,
    subtitle: cleanText(info.subtitle),
    authors: cleanArray(info.authors),
    publisher: cleanText(info.publisher),
    publishedDate: cleanText(info.publishedDate),
    language: normalizeLanguage(info.language),
    isbn10: isbns.isbn10,
    isbn13: isbns.isbn13,
    pageCount: typeof info.pageCount === "number" ? info.pageCount : undefined,
    categories: cleanArray(info.categories),
    description: cleanText(info.description),
    thumbnailUrl: secureImageUrl(imageLinks.extraLarge || imageLinks.large || imageLinks.medium || imageLinks.thumbnail),
    externalUrl: cleanText(info.infoLink),
  };
}

function buildLocUrl(query: string, field: MetadataSearchField, limit: number) {
  const cleanQuery = field === "isbn" ? query.replace(/[^0-9Xx]/g, "") : `"${query.replace(/"/g, " ")}"`;
  const params = new URLSearchParams({
    version: "1.1",
    operation: "searchRetrieve",
    query: cleanQuery,
    startRecord: "1",
    maximumRecords: String(limit),
    recordSchema: "mods",
  });
  return `http://lx2.loc.gov:210/LCDB?${params.toString()}`;
}

function decodeXmlText(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'");
}

function textFromXml(source: string, tag: string) {
  return cleanText(decodeXmlText(source.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] || "").replace(/<[^>]+>/g, " "));
}

function textsFromXml(source: string, tag: string) {
  return Array.from(source.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi")))
    .map((match) => cleanText(decodeXmlText(match[1]!).replace(/<[^>]+>/g, " ")))
    .filter((item): item is string => Boolean(item));
}

function attrValue(source: string, attr: string) {
  return source.match(new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`, "i"))?.[1];
}

function parsePageCountFromExtent(extent: string | undefined) {
  if (!extent) return undefined;
  const match = extent.match(/\b(\d{2,4})\s*(?:p\.|pages|pp\.)/i);
  if (!match) return undefined;
  const value = Number.parseInt(match[1]!, 10);
  return Number.isFinite(value) ? value : undefined;
}

function mapLocMods(mods: string, index: number): BookMetadataCandidate | null {
  const title = textFromXml(mods, "title");
  if (!title) return null;
  // Names also appear as what the book is about, and in works it relates to.
  const own = mods.replace(/<(subject|relatedItem)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const nameBlocks = Array.from(own.matchAll(/<name\b([^>]*)>([\s\S]*?)<\/name>/gi));
  const authors = nameBlocks
    .filter((match) => attrValue(match[1]!, "type") !== "conference")
    .map((match) => textFromXml(match[2]!, "namePart"))
    .filter((item): item is string => Boolean(item));
  const origin = mods.match(/<originInfo\b[^>]*>([\s\S]*?)<\/originInfo>/i)?.[1] || "";
  const identifiers = Array.from(mods.matchAll(/<identifier\b([^>]*)>([\s\S]*?)<\/identifier>/gi));
  const isbnValues = identifiers
    .filter((match) => attrValue(match[1]!, "type") === "isbn")
    .map((match) => decodeXmlText(match[2]!));
  const lccn = identifiers.find((match) => attrValue(match[1]!, "type") === "lccn")?.[2];
  const isbns = normalizeIsbn(isbnValues);
  const recordId = textFromXml(mods, "recordIdentifier") || decodeXmlText(lccn || "") || String(index);

  return {
    id: `loc:${recordId}`,
    source: "loc",
    sourceLabel: SOURCE_LABELS.loc,
    title,
    authors: uniq(authors).slice(0, 4),
    publisher: textFromXml(origin, "agent"),
    publishedDate: textFromXml(origin, "dateIssued"),
    language: normalizeLanguage(textFromXml(mods, "languageTerm")),
    isbn10: isbns.isbn10,
    isbn13: isbns.isbn13,
    pageCount: parsePageCountFromExtent(textFromXml(mods, "extent")),
    categories: uniq([...textsFromXml(mods, "topic"), ...textsFromXml(mods, "genre")]).slice(0, 6),
    description: textFromXml(mods, "abstract"),
    externalUrl: recordId ? `https://lccn.loc.gov/${encodeURIComponent(recordId)}` : undefined,
  };
}

async function fetchJson(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function fetchText(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** Library catalogs write "New York, N.Y. : Scholastic Inc.," */
const publisherName = (value: string | undefined) =>
  value?.replace(/^[^:]+\s:\s*/, "").replace(/\s*,$/, "").trim() || undefined;
/** What library catalogs call the kind of object, not what the book is about. */
const CARRIERS = new Set(["text", "bibliography", "large type books", "electronic books", "accessible book", "protected daisy", "in library"]);

async function askSource(
  source: MetadataSearchSource,
  query: string,
  field: MetadataSearchField,
  limit: number,
  options: MetadataSearchOptions,
  signal: AbortSignal,
): Promise<Array<BookMetadataCandidate | null>> {
  if (source === "openlibrary" && field === "isbn") {
    const isbn = query.replace(/[^0-9Xx]/g, "").toUpperCase();
    const data = await fetchJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`, signal);
    return (Object.values(data ?? {}) as OpenLibraryEdition[]).map((edition) => mapOpenLibraryEdition(edition, isbn));
  }
  if (source === "openlibrary") {
    const data = await fetchJson(buildOpenLibraryUrl(query, field, limit), signal);
    return (data.docs || []).map(mapOpenLibraryBook);
  }
  if (source === "google") {
    const data = await fetchJson(buildGoogleBooksUrl(query, field, limit, options.googleBooksKey), signal);
    return (data.items || []).map(mapGoogleBook);
  }
  if (source === "loc") {
    const data = await fetchText(buildLocUrl(query, field, limit), signal);
    return Array.from(data.matchAll(/<mods\b[\s\S]*?<\/mods>/gi)).map((match, index) => mapLocMods(match[0], index));
  }
  const drafts = await EXTRA_CATALOGS[source]!({ query, field, limit, signal });
  return drafts.map((draft) => ({
    ...draft,
    id: `${source}:${draft.id}`,
    source,
    sourceLabel: SOURCE_LABELS[source],
    authors: draft.authors ?? [],
    categories: uniq(draft.categories ?? []).slice(0, 8),
    language: normalizeLanguage(draft.language),
    thumbnailUrl: secureImageUrl(draft.thumbnailUrl),
  }));
}

export async function searchBookMetadata(
  source: MetadataSearchSource,
  query: string,
  field: MetadataSearchField,
  limit = 12,
  options: MetadataSearchOptions = {},
): Promise<BookMetadataCandidate[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error("timeout")), options.timeoutMs ?? SOURCE_TIMEOUT_MS);
  try {
    const found = await askSource(source, cleanQuery, field, limit, options, abort.signal);
    return found.filter((candidate): candidate is BookMetadataCandidate => Boolean(candidate?.title)).map((candidate) => ({
      ...candidate,
      // Library catalogs write "Surname, Name, 1839-1908."
      authors: uniq(candidate.authors.map(displayName)),
      translator: candidate.translator ? displayName(candidate.translator) : undefined,
      publisher: publisherName(candidate.publisher),
      categories: uniq(candidate.categories.map((category) => category.replace(/\s*\.$/, "").trim())).filter((category) => !CARRIERS.has(category.toLowerCase())),
    }));
  } finally {
    clearTimeout(timer);
  }
}

/** The catalogs worth asking about any book. */
export const catalogsFor = (field: MetadataSearchField): MetadataSearchSource[] =>
  METADATA_SOURCES.filter((item) => !SPECIAL_SOURCES.has(item) && (item !== "brasil" || field === "isbn"));

export async function searchBookMetadataSources(
  source: MetadataSearchScope,
  query: string,
  field: MetadataSearchField,
  limit = 12,
  options: MetadataSearchOptions = {},
): Promise<BookMetadataSearchResponse> {
  const sources: MetadataSearchSource[] = source === "all" ? catalogsFor(field) : [source];
  const settled = await Promise.allSettled(
    sources.map(async (item) => ({
      source: item,
      results: await searchBookMetadata(item, query, field, limit, { ...(sources.length > 1 ? { timeoutMs: SHARED_TIMEOUT_MS } : {}), ...options }),
    })),
  );
  const warnings: string[] = [];
  const results: BookMetadataCandidate[] = [];

  settled.forEach((entry, index) => {
    if (entry.status === "fulfilled") {
      results.push(...entry.value.results);
      return;
    }
    warnings.push(`${SOURCE_LABELS[sources[index]!]}: ${entry.reason instanceof Error ? entry.reason.message : String(entry.reason)}`);
  });

  return {
    results: rankCandidates(dedupeMetadataCandidates(results), query, field),
    warnings,
  };
}

export function dedupeMetadataCandidates(candidates: BookMetadataCandidate[]) {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = [
      candidate.title.toLowerCase(),
      candidate.authors.join(",").toLowerCase(),
      candidate.isbn13 || candidate.isbn10 || "",
    ].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The candidate as fields of a book. The identifier is not here: it belongs to the file. */
export function candidateToEditableMetadata(candidate: BookMetadataCandidate) {
  return {
    title: candidate.title,
    subtitle: candidate.subtitle || "",
    author: joinPeople(candidate.authors),
    translator: candidate.translator || "",
    description: candidate.description || "",
    isbn: candidate.isbn13 || candidate.isbn10 || "",
    publisher: candidate.publisher || "",
    publishDate: candidate.publishedDate || "",
    language: candidate.language || "",
    subject: joinTags(uniq(candidate.categories)),
    series: candidate.series || "",
    seriesIndex: candidate.seriesIndex || "",
    titleSort: sortTitle(candidate.title, candidate.language),
    authorSort: joinPeople(candidate.authors.map(sortName)),
    pageCount: candidate.pageCount,
  };
}
