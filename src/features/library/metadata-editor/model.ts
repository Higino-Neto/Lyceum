/** What the metadata editor shows, suggests and saves, for one book or for many. Pure. */
import type { BookMetadataCandidate } from "../../../api/bookMetadataSearch";
import { authorLikeness, fold, matchConfidence, suggestFields, SURE_MATCH, titleLikeness } from "../../../api/metadataSuggestions";
import type { DocumentMetadataPatch } from "../../../core/library/document-metadata";
import { authorKey, sortName } from "../../../core/library/naming";
import { joinPeople, joinTags, splitPeople, splitTags } from "../../../core/library/valueLists";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";

export const FIELDS = [
  "title", "subtitle", "author", "translator", "publisher", "publishDate", "language", "isbn", "series", "seriesIndex",
  "mainSubject", "subject", "description", "authorSort", "titleSort", "rating",
] as const;
export type Field = (typeof FIELDS)[number];
/** Everything as text; `subject` holds the tags and `rating` goes from 1 to 10, empty when there is none. */
export type Form = Record<Field, string>;
export interface Subject { id: string; label: string }
/** `also`: what comes along, because it belongs to the same edition. `count`: how many of the books have it. */
export interface Option { value: string; label?: string; also?: Partial<Form>; count?: number }

/** What a complete record has; the rest is optional. */
const EXPECTED: readonly Field[] = ["title", "author", "publisher", "publishDate", "language", "mainSubject", "subject", "description"];
/** These describe one printing: mixing two of them describes none. */
const EDITION = ["publisher", "publishDate", "isbn"] as const satisfies readonly Field[];
/** One value per book: they make no sense for many at once. */
export const OWN_FIELDS: readonly Field[] = ["title", "subtitle", "isbn", "description", "titleSort", "authorSort", "translator"];
const isEdition = (field: Field) => (EDITION as readonly Field[]).includes(field);
const LONGEST_TAG = 40;

const withoutExtension = (title: string, type?: string | null) =>
  type ? title.replace(new RegExp(`\\.${type.replace(/\W/g, "")}$`, "i"), "") : title;

export function formOf(book: BookWithThumbnail): Form {
  const form = Object.fromEntries(FIELDS.map((field) => [field, String(book[field] ?? "")])) as Form;
  return { ...form, title: withoutExtension(form.title, book.fileType), rating: Number(form.rating) > 0 ? form.rating : "" };
}

export const changedFields = (before: Form, now: Form) => FIELDS.filter((field) => before[field].trim() !== now[field].trim());
export const missingFields = (form: Form) => EXPECTED.filter((field) => !form[field].trim()).length;

/** Only what changed; an empty text clears the field. */
export function patchOf(before: Form, now: Form, subjects: readonly Subject[]): DocumentMetadataPatch {
  return patchOfFields(now, changedFields(before, now), subjects);
}
export function patchOfFields(now: Form, fields: readonly Field[], subjects: readonly Subject[]): DocumentMetadataPatch {
  const patch: DocumentMetadataPatch = {};
  for (const field of fields) {
    if (field === "rating") patch.rating = Number(now.rating) || 0;
    else patch[field] = now[field].trim();
  }
  if (patch.mainSubject !== undefined) patch.mainSubjectLabel = subjects.find(({ id }) => id === patch.mainSubject)?.label ?? "";
  return patch;
}

/** The score is of the book, whatever the file. */
export const canBeOwn = (field: Field) => field !== "rating";
/** What a file has of its own when it goes from `now` to `next`. The value of the book, typed in the file, follows the book again. */
export function ownAfter(general: Form, own: Partial<Form>, next: Form): Partial<Form> {
  const now = { ...general, ...own };
  const result = { ...own };
  for (const field of FIELDS) {
    if (!canBeOwn(field) || next[field] === now[field]) continue;
    if (next[field] === general[field]) delete result[field];
    else result[field] = next[field];
  }
  return result;
}

/** The values all the books share. Of tags, the ones every book has. */
export function sharedForm(forms: readonly Form[]): Form {
  const [first, ...others] = forms;
  return Object.fromEntries(FIELDS.map((field) => {
    if (!first) return [field, ""];
    if (field !== "subject") return [field, others.every((form) => form[field] === first[field]) ? first[field] : ""];
    const rest = others.map((form) => new Set(splitTags(form.subject)));
    return [field, joinTags(splitTags(first.subject).filter((tag) => rest.every((tags) => tags.has(tag))))];
  })) as Form;
}
export const isMixed = (forms: readonly Form[], field: Field) => forms.some((form) => form[field] !== forms[0]![field]);

/** The tags typed for many books are added to, or taken from, what each one has. */
export function setShared(form: Form, field: Field, value: string, shared: Form): Form {
  if (field !== "subject") return { ...form, [field]: value };
  const common = new Set(splitTags(shared.subject));
  return { ...form, subject: joinTags([...splitTags(form.subject).filter((tag) => !common.has(tag)), ...splitTags(value)]) };
}

const FILE_NAME = /_|\bv\d+$/i;
/** A title that came from a file name, ready to search. */
export function searchText(title: string): string {
  const clean = title.replace(/_+/g, " ").replace(/[([][^)\]]*[)\]]/g, " ").replace(/\bv\d+\s*$/i, "").replace(/\s+/g, " ").trim();
  return clean || title.trim();
}

/** Results that may be this book: the title, or most of what was searched, is there. By the same author when any is. */
export function relevant(form: Form, query: string, candidates: readonly BookMetadataCandidate[]): BookMetadataCandidate[] {
  const authors = splitPeople(form.author);
  const asked = fold(query).split(" ");
  const close = candidates.filter((candidate) => {
    if (Math.max(titleLikeness(query, candidate.title), titleLikeness(form.title, candidate.title)) >= 0.6) return true;
    const given = new Set(fold(`${candidate.title} ${candidate.authors.join(" ")}`).split(" "));
    return asked.filter((word) => given.has(word)).length > asked.length / 2;
  });
  if (authors.length === 0) return close;
  const sameAuthor = close.filter((candidate) => !candidate.authors.length || authorLikeness(authors, candidate.authors) > 0);
  return sameAuthor.length ? sameAuthor : close;
}

function sameTitle(title: string, candidate: BookMetadataCandidate): boolean {
  const [own, given] = [fold(title), fold(candidate.title)];
  const short = title.split(/\s*[:(]|\s[-–—]\s/)[0]!;
  return own === given || own === fold(`${candidate.title} ${candidate.subtitle ?? ""}`) || (!candidate.subtitle && fold(short) === given);
}

/** Only what is surely this book, good enough to fill it in without asking. */
export function sureMatches(form: Form, query: string, candidates: readonly BookMetadataCandidate[]): BookMetadataCandidate[] {
  const authors = splitPeople(form.author);
  const isbn = form.isbn.replace(/[^0-9Xx]/g, "").toUpperCase();
  const byIsbn = (candidate: BookMetadataCandidate) => Boolean(isbn) && (candidate.isbn13 === isbn || candidate.isbn10 === isbn);
  const titled = (candidate: BookMetadataCandidate) => sameTitle(form.title, candidate) || sameTitle(query, candidate);
  if (authors.length) {
    return candidates.filter((candidate) => byIsbn(candidate) || (titled(candidate)
      && matchConfidence({ title: candidate.title, authors }, candidate) >= SURE_MATCH));
  }
  if (candidates.some(byIsbn)) return candidates.filter(byIsbn);
  // The file name often says both: "Mary Shelley - Frankenstein".
  const named = new Set(fold(form.title).split(" "));
  const inName = candidates.filter((candidate) => candidate.authors[0]
    && fold(`${candidate.title} ${sortName(candidate.authors[0]).split(",")[0]!}`).split(" ").every((word) => named.has(word)));
  if (inName.length) return inName;
  // Without an author, the one most catalogs name, when no other comes near.
  const byAuthor = new Map<string, BookMetadataCandidate[]>();
  for (const candidate of candidates) {
    if (!candidate.authors[0] || !titled(candidate)) continue;
    const key = authorKey(candidate.authors[0]);
    byAuthor.set(key, [...(byAuthor.get(key) ?? []), candidate]);
  }
  const [first, second] = [...byAuthor.values()].sort((a, b) => b.length - a.length);
  return first && first.length >= 2 && first.length >= 2 * (second?.length ?? 0) ? first : [];
}

const editionOf = (candidate: BookMetadataCandidate): Partial<Form> => ({
  publisher: candidate.publisher ?? "", publishDate: candidate.publishedDate ?? "", isbn: candidate.isbn13 ?? candidate.isbn10 ?? "",
});
const filledEdition = (candidate: BookMetadataCandidate) => Object.values(editionOf(candidate)).filter(Boolean).length;
const fullestFirst = (candidates: readonly BookMetadataCandidate[]) => [...candidates].sort((a, b) => filledEdition(b) - filledEdition(a));

/** Tags the catalogs give, the most repeated first. `agreed`: only what at least two catalogs say. */
function tagsOf(candidates: readonly BookMetadataCandidate[], agreed = false): string[] {
  const seen = new Map<string, { tag: string; times: number; sources: Set<string> }>();
  for (const candidate of candidates) {
    for (const tag of new Set(candidate.categories.map((category) => category.trim()))) {
      if (!tag || tag.length > LONGEST_TAG) continue;
      const known = seen.get(fold(tag));
      if (known) {
        known.times += 1;
        known.sources.add(candidate.source);
      } else seen.set(fold(tag), { tag, times: 1, sources: new Set([candidate.source]) });
    }
  }
  return [...seen.values()].filter(({ sources }) => !agreed || sources.size > 1).sort((a, b) => b.times - a.times).map(({ tag }) => tag);
}
function subjectsOf(tags: readonly string[], subjects: readonly Subject[]): Subject[] {
  const byName = new Map(subjects.flatMap((subject) => [[fold(subject.id), subject], [fold(subject.label), subject]] as const));
  const found = [...new Set(tags.flatMap((tag) => [tag, ...tag.split("/")]).flatMap((name) => byName.get(fold(name)) ?? []))];
  // "Fiction" says less than the kind of fiction it is.
  return found.sort((a, b) => Number(a.id === "fiction") - Number(b.id === "fiction"));
}

export type Options = Partial<Record<Field, Option[]>>;

/** Values found for each field of one book, without the one it already has. */
export function optionsFor(form: Form, before: Form, candidates: readonly BookMetadataCandidate[], subjects: readonly Subject[]): Options {
  const options: Options = {};
  const editions = fullestFirst(candidates);
  for (const [name, values] of Object.entries(suggestFields(candidates))) {
    const field = name as Field;
    options[field] = values.filter(({ value }) => value !== form[field]).map(({ value }) => {
      if (field === "series") return { value, also: { seriesIndex: candidates.find((candidate) => candidate.series === value && candidate.seriesIndex)?.seriesIndex ?? "" } };
      if (!isEdition(field)) return { value };
      const edition = editions.map(editionOf).find((found) => fold(found[field] ?? "") === fold(value)) ?? {};
      // What this edition does not say goes back to what the book had, not to another edition.
      return { value, also: Object.fromEntries(EDITION.map((key) => [key, edition[key] || before[key]])) };
    });
  }
  const tags = tagsOf(candidates);
  const own = new Set(splitTags(form.subject).map(fold));
  options.subject = tags.filter((tag) => !own.has(fold(tag))).map((value) => ({ value }));
  options.mainSubject = subjectsOf(tags, subjects).filter(({ id }) => id !== form.mainSubject).map(({ id, label }) => ({ value: id, label }));
  return options;
}

/** For many books: the values some of them have, then what was found for tags and subject. */
export function sharedOptions(forms: readonly Form[], found: readonly Options[], subjects: readonly Subject[]): Options {
  const shared = sharedForm(forms);
  const options: Options = {};
  for (const field of FIELDS) {
    if (OWN_FIELDS.includes(field) || field === "rating" || field === "publishDate" || field === "seriesIndex") continue;
    const counts = new Map<string, number>();
    for (const form of forms) for (const value of field === "subject" ? splitTags(form.subject) : [form[field]]) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    const label = (value: string) => (field === "mainSubject" ? subjects.find(({ id }) => id === value)?.label : undefined);
    const mine = new Set(field === "subject" ? splitTags(shared.subject) : [shared[field]]);
    const existing: Option[] = [...counts].filter(([value]) => !mine.has(value)).sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, label: label(value), count }));
    const extra = field === "subject" || field === "mainSubject"
      ? [...new Map(found.flatMap((of) => (of[field] ?? []).slice(0, 3)).map((option) => [option.value, option])).values()].filter(({ value }) => !counts.has(value))
      : [];
    options[field] = [...existing, ...extra];
  }
  return options;
}

/** Takes one option: a tag joins the others, the rest replaces what was there. */
export function takeOption(form: Form, field: Field, option: Option): Form {
  if (field === "subject") return { ...form, subject: joinTags([...splitTags(form.subject), option.value]) };
  return { ...form, ...option.also, [field]: option.value };
}

/** The people at least half of the results name, as most of them write it. Some list characters and illustrators as authors. */
function authorsOf(candidates: readonly BookMetadataCandidate[]): string {
  const signed = candidates.filter((candidate) => candidate.authors.length > 0);
  const people = new Map<string, string[]>();
  for (const { authors } of signed) {
    for (const name of authors) {
      const surname = fold(sortName(name).split(",")[0]!);
      people.set(surname, [...(people.get(surname) ?? []), name]);
    }
  }
  const usual = (names: string[]) => [...names].sort((a, b) => names.filter((name) => name === b).length - names.filter((name) => name === a).length || a.length - b.length)[0]!;
  return joinPeople([...people.values()].filter((names) => names.length * 2 >= signed.length).map(usual));
}

const sameLanguage = (a: string | undefined, b: string | undefined) => !a || !b || a.slice(0, 2).toLowerCase() === b.slice(0, 2).toLowerCase();

/** The best result and the ones that say the same book, when none is certain. */
function likelyMatches(form: Form, candidates: readonly BookMetadataCandidate[]): BookMetadataCandidate[] {
  const authors = splitPeople(form.author);
  const possible = candidates.filter((candidate) => sameLanguage(form.language, candidate.language)
    && (!authors.length || !candidate.authors.length || authorLikeness(authors, candidate.authors) > 0));
  const best = possible.find((candidate) => sameTitle(form.title, candidate)) ?? possible[0];
  if (!best) return [];
  return candidates.filter((candidate) => candidate === best || (titleLikeness(best.title, candidate.title) >= SURE_MATCH
    && authorLikeness(best.authors, candidate.authors) > 0));
}

/**
 * Fills what is empty from what is surely this book. Nothing the user has is changed, but a file name in place of a title.
 * `trusting`: with one book in sight, the best result will do, and gaps that no single edition fills take the first suggestion.
 */
export function fillGaps(form: Form, query: string, candidates: readonly BookMetadataCandidate[], subjects: readonly Subject[], trusting = false): Form {
  const certain = sureMatches(form, query, candidates).filter((candidate) => sameLanguage(form.language, candidate.language));
  const sure = certain.length || !trusting ? certain
    : likelyMatches(form, candidates).filter((candidate) => sameLanguage(form.language, candidate.language));
  const [edition] = fullestFirst(sure);
  if (!edition) return form;
  const peers = sure.filter((candidate) => sameLanguage(form.language || edition.language, candidate.language));
  const found = suggestFields(peers);
  const next = { ...form };
  const fill = (field: Field, value: string | undefined) => { if (!next[field].trim() && value) next[field] = value; };

  const held = EDITION.filter((field) => form[field].trim());
  const printing = held.length === 0 ? edition : fullestFirst(peers).find((candidate) => {
    const has = editionOf(candidate);
    return held.every((field) => (field === "publishDate" ? has[field]?.slice(0, 4) === form[field].slice(0, 4) : fold(has[field] ?? "") === fold(form[field])));
  });
  if (printing) for (const field of EDITION) fill(field, editionOf(printing)[field]);

  if (FILE_NAME.test(form.title)) next.title = edition.title;
  fill("author", authorsOf(peers));
  fill("language", edition.language);
  fill("description", found.description?.[0]?.value);
  if (!form.series.trim() && found.series?.[0]) {
    next.series = found.series[0].value;
    next.seriesIndex = peers.find((candidate) => candidate.series === next.series && candidate.seriesIndex)?.seriesIndex ?? form.seriesIndex;
  }
  fill("subject", joinTags(tagsOf(peers, true).slice(0, 3)));
  fill("mainSubject", subjectsOf(tagsOf(peers), subjects)[0]?.id);
  if (trusting) {
    fill("publisher", found.publisher?.[0]?.value);
    fill("publishDate", found.publishDate?.[0]?.value);
    fill("subject", joinTags(tagsOf(peers).slice(0, 3)));
  }
  return next;
}
