/** Puts the answers of several catalogs together: order, best match, and the values found for each field. Pure. */
import { authorKey, sortName, sortTitle } from "../core/library/naming";
import { joinPeople, joinTags } from "../core/library/valueLists";
import type { BookMetadataCandidate, MetadataSearchField, MetadataSearchSource } from "./bookMetadataSearch";

export const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const words = (value: string) => new Set(fold(value).split(" ").filter(Boolean));

/** 0 to 1: how much two titles share, whatever the order, accents and subtitle. */
export function titleLikeness(a: string, b: string): number {
  const [first, second] = [fold(a), fold(b)];
  if (!first || !second) return 0;
  if (first === second) return 1;
  // A title with and without its subtitle.
  if (first.startsWith(`${second} `) || second.startsWith(`${first} `)) return 0.9;
  const [left, right] = [words(a), words(b)];
  const shared = [...left].filter((word) => right.has(word)).length;
  return (2 * shared) / (left.size + right.size);
}

const surname = (name: string) => fold(sortName(name).split(",")[0]!);
export function authorLikeness(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  if (a.some((name) => b.some((other) => authorKey(name) === authorKey(other)))) return 1;
  return a.some((name) => b.some((other) => surname(name) === surname(other))) ? 0.7 : 0;
}

function completeness(candidate: BookMetadataCandidate): number {
  const filled = [candidate.authors.length, candidate.publisher, candidate.publishedDate, candidate.description, candidate.isbn13 ?? candidate.isbn10, candidate.thumbnailUrl, candidate.language];
  return filled.filter(Boolean).length / filled.length;
}

/** Closest first; among equals, the one that says more. The order of the catalogs breaks ties. */
export function rankCandidates(candidates: BookMetadataCandidate[], query: string, field: MetadataSearchField): BookMetadataCandidate[] {
  const close = (candidate: BookMetadataCandidate) =>
    field === "title" ? titleLikeness(candidate.title, query) : field === "author" ? authorLikeness(candidate.authors, [query])
        : Number([candidate.isbn13, candidate.isbn10].includes(query.replace(/[^0-9Xx]/g, "").toUpperCase()));
  return candidates.map((candidate, index) => ({ candidate, index, score: close(candidate) * 3 + completeness(candidate) }))
    .sort((a, b) => b.score - a.score || a.index - b.index).map((entry) => entry.candidate);
}

export interface KnownBook { title: string; authors: string[]; isbn?: string | null; language?: string | null }

/** 0 to 1: how sure it is that the candidate is this book. */
export function matchConfidence(book: KnownBook, candidate: BookMetadataCandidate): number {
  const isbn = book.isbn?.replace(/[^0-9Xx]/g, "");
  if (isbn && (candidate.isbn13 === isbn || candidate.isbn10 === isbn)) return 1;
  const title = Math.max(
    titleLikeness(book.title, candidate.title),
    candidate.subtitle ? titleLikeness(book.title, `${candidate.title} ${candidate.subtitle}`) : 0,
  );
  if (book.authors.length === 0 || candidate.authors.length === 0) return title * 0.6;
  return title * 0.6 + authorLikeness(book.authors, candidate.authors) * 0.4;
}

export type SuggestedField =
  | "title" | "subtitle" | "author" | "translator" | "publisher" | "publishDate" | "language" | "isbn"
  | "subject" | "series" | "seriesIndex" | "description" | "authorSort" | "titleSort";
export interface Suggestion { value: string; sources: MetadataSearchSource[] }
export type FieldSuggestions = Partial<Record<SuggestedField, Suggestion[]>>;

const fieldsOf = (candidate: BookMetadataCandidate): Partial<Record<SuggestedField, string | undefined>> => ({
  title: candidate.title,
  subtitle: candidate.subtitle,
  author: joinPeople(candidate.authors),
  translator: candidate.translator,
  publisher: candidate.publisher,
  publishDate: candidate.publishedDate,
  language: candidate.language,
  isbn: candidate.isbn13 ?? candidate.isbn10,
  subject: joinTags(candidate.categories),
  series: candidate.series,
  seriesIndex: candidate.series ? candidate.seriesIndex : undefined,
  description: candidate.description,
  authorSort: joinPeople(candidate.authors.map(sortName)),
  titleSort: sortTitle(candidate.title, candidate.language),
});

/** The different values found for each field, and which catalogs say so; the value more catalogs agree on comes first. */
export function suggestFields(candidates: readonly BookMetadataCandidate[]): FieldSuggestions {
  const found = new Map<SuggestedField, Map<string, Suggestion>>();
  for (const candidate of candidates) {
    for (const [field, raw] of Object.entries(fieldsOf(candidate)) as Array<[SuggestedField, string | undefined]>) {
      const value = raw?.trim();
      if (!value) continue;
      const values = found.get(field) ?? new Map<string, Suggestion>();
      const known = values.get(fold(value));
      if (!known) values.set(fold(value), { value, sources: [candidate.source] });
      else if (!known.sources.includes(candidate.source)) known.sources.push(candidate.source);
      found.set(field, values);
    }
  }
  return Object.fromEntries([...found].map(([field, values]) => [
    field,
    [...values.values()].sort((a, b) => b.sources.length - a.sources.length
      // Of descriptions, the longest says most.
      || (field === "description" ? b.value.length - a.value.length : 0)),
  ]));
}

export interface CoverSuggestion { url: string; source: MetadataSearchSource }
export function suggestCovers(candidates: readonly BookMetadataCandidate[]): CoverSuggestion[] {
  const seen = new Set<string>();
  return candidates.flatMap(({ thumbnailUrl: url, source }) => {
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ url, source }];
  });
}

export const SURE_MATCH = 0.85;

/** What to propose for a book with gaps: only the fields it lacks, only from catalogs that surely mean this book. */
export function proposeForBook(book: KnownBook & Partial<Record<SuggestedField, string | null>>, candidates: readonly BookMetadataCandidate[]) {
  const matches = candidates.map((candidate) => ({ candidate, confidence: matchConfidence(book, candidate) }))
    .filter((match) => match.confidence >= SURE_MATCH).sort((a, b) => b.confidence - a.confidence);
  // An edition in another language would bring its own publisher, date and description.
  const language = book.language?.slice(0, 2).toLowerCase();
  const same = matches.map((match) => match.candidate)
    .filter((candidate) => !language || !candidate.language || candidate.language.slice(0, 2).toLowerCase() === language);
  const suggestions = suggestFields(same);
  const patch: Partial<Record<SuggestedField, Suggestion>> = {};
  for (const [field, values] of Object.entries(suggestions) as Array<[SuggestedField, Suggestion[]]>) {
    if (field === "title" || field === "titleSort" || field === "seriesIndex" || book[field]?.trim()) continue;
    if (field === "author" && book.authors.length > 0) continue;
    patch[field] = values[0]!;
  }
  // Number and series come from the same catalog, or the number means nothing.
  const numbered = same.find((candidate) => candidate.series === patch.series?.value && candidate.seriesIndex);
  if (patch.series && numbered) patch.seriesIndex = { value: numbered.seriesIndex!, sources: [numbered.source] };
  return { confidence: matches[0]?.confidence ?? 0, patch, covers: suggestCovers(same) };
}
