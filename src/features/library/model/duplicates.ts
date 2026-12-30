import { bookKeyOf } from "../../../core/library/library-books";
import { getTitleWithoutExtension } from "./folders";
import { normalizeText } from "./search";

/**
 * Finds the files that are the same book. What surely is comes chosen; the rest
 * says why it needs a look: a missing author, titles that differ, another ISBN.
 */

/** Why a file may not be the same book. */
export type DuplicateDoubt = "noAuthor" | "titles" | "isbn";

export interface DuplicateCandidate {
  id: number;
  fileHash: string;
  title: string;
  author?: string | null;
  isbn?: string | null;
  identifier?: string | null;
  fileType?: string | null;
  filePath?: string | null;
  libraryBookId?: string | null;
}

/** A book of the library, with one file or many. */
export interface DuplicateBook<T extends DuplicateCandidate = DuplicateCandidate> {
  key: string;
  files: T[];
  doubt: DuplicateDoubt | null;
}
export interface DuplicateGroup<T extends DuplicateCandidate = DuplicateCandidate> {
  key: string;
  /** At least two of the books are surely the same. The others have a doubt. */
  sure: boolean;
  books: DuplicateBook<T>[];
  doubts: DuplicateDoubt[];
}

const LEADING_ARTICLES = new Set([
  "the", "a", "an", "o", "os", "as", "um", "uma", "el", "la", "los", "las", "le", "les", "der", "die", "das", "il", "lo",
]);
const NOISE_TOKENS = new Set(["ebook", "epub", "pdf", "mobi", "azw3", "retail", "kindle", "edition", "edicao", "ed"]);
const FUZZY_THRESHOLD = 0.86;

export function normalizeDuplicateTitle(title: string, fileType?: string | null): string {
  const withoutExtension = getTitleWithoutExtension(title || "", fileType ?? undefined);
  const mainTitle = withoutExtension
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .split(/\s[:–—]\s|:\s|\s-\s/)[0] ?? "";
  const tokens = normalizeText(mainTitle)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token && !NOISE_TOKENS.has(token));
  while (tokens.length > 1 && LEADING_ARTICLES.has(tokens[0] ?? "")) tokens.shift();
  return tokens.join(" ");
}

function authorTokens(author: string | null | undefined): Set<string> {
  if (!author) return new Set();
  return new Set(
    normalizeText(author)
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((token) => token.length >= 3 && token !== "and"),
  );
}

/** Unknown authors never block a match; known ones must share a name token. */
export function authorsCompatible(left: string | null | undefined, right: string | null | undefined): boolean {
  const leftTokens = authorTokens(left);
  const rightTokens = authorTokens(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) return true;
  for (const token of leftTokens) if (rightTokens.has(token)) return true;
  return false;
}

export function normalizeIsbn(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.toUpperCase().replace(/[^0-9X]/g, "");
  if (/^\d{13}$/.test(compact) && (compact.startsWith("978") || compact.startsWith("979"))) return compact;
  if (/^\d{9}[\dX]$/.test(compact)) {
    const core = `978${compact.slice(0, 9)}`;
    const sum = core.split("").reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
    return `${core}${(10 - (sum % 10)) % 10}`;
  }
  return null;
}

function bigrams(value: string): Map<string, number> {
  const compact = value.replace(/\s+/g, " ");
  const grams = new Map<string, number>();
  for (let index = 0; index < compact.length - 1; index += 1) {
    const gram = compact.slice(index, index + 2);
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  return grams;
}

/** Sørensen–Dice similarity on character bigrams (0..1). */
export function titleSimilarity(left: string, right: string): number {
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const leftGrams = bigrams(left);
  const rightGrams = bigrams(right);
  let overlap = 0;
  let leftTotal = 0;
  let rightTotal = 0;
  for (const count of leftGrams.values()) leftTotal += count;
  for (const [gram, count] of rightGrams) {
    rightTotal += count;
    overlap += Math.min(count, leftGrams.get(gram) || 0);
  }
  return (2 * overlap) / (leftTotal + rightTotal);
}

/** The whole title, with its subtitle and volume. */
function wholeTitle(title: string, fileType?: string | null): string {
  const tokens = normalizeText(getTitleWithoutExtension(title || "", fileType ?? undefined))
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length > 1 && LEADING_ARTICLES.has(tokens[0]!)) tokens.shift();
  return tokens.join(" ");
}

/** Known on both sides, and every name of the shorter one is in the other. */
function sameAuthor(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  const [few, many] = left.size <= right.size ? [left, right] : [right, left];
  return few.size > 0 && [...few].every((token) => many.has(token));
}

const numbersOf = (title: string) => (title.match(/\d+/g) ?? []).join(" ");
const isbnOf = (file: DuplicateCandidate) => normalizeIsbn(file.isbn) || normalizeIsbn(file.identifier);

/** Folder and name without the extension: what a conversion made next to its source shares with it. */
function placeOf(file: DuplicateCandidate): string | null {
  const path = file.filePath?.replace(/\\/g, "/");
  return path ? path.replace(/\.[a-z0-9]{1,8}$/i, "").toLowerCase() : null;
}

interface Traits { titles: Set<string>; authors: Set<string>; isbns: Set<string>; places: Set<string> }

function traitsOf(files: readonly DuplicateCandidate[]): Traits {
  return {
    titles: new Set(files.map((file) => wholeTitle(file.title, file.fileType)).filter((title) => title.length >= 2)),
    authors: new Set(files.flatMap((file) => [...authorTokens(file.author)])),
    isbns: new Set(files.flatMap((file) => isbnOf(file) ?? [])),
    places: new Set(files.flatMap((file) => placeOf(file) ?? [])),
  };
}

const meet = (left: ReadonlySet<string>, right: ReadonlySet<string>) => [...left].some((value) => right.has(value));

/** One is the other without its subtitle, or they differ by a few letters. Another number is another volume. */
function closeTitles(left: string, right: string): boolean {
  if (numbersOf(left) !== numbersOf(right)) return false;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.length >= 4 && long.startsWith(`${short} `)) return true;
  return short.length >= 6 && titleSimilarity(left, right) >= FUZZY_THRESHOLD;
}

/** Nothing: two books. Null: surely the same. */
function compare(left: Traits, right: Traits): DuplicateDoubt | null | undefined {
  const otherIsbn = left.isbns.size > 0 && right.isbns.size > 0 && !meet(left.isbns, right.isbns);
  if (meet(left.places, right.places)) return otherIsbn ? "isbn" : null;
  const known = left.authors.size > 0 && right.authors.size > 0;
  const author = sameAuthor(left.authors, right.authors);
  if (meet(left.titles, right.titles)) {
    if (author) return otherIsbn ? "isbn" : null;
    return known ? undefined : "noAuthor";
  }
  if (meet(left.isbns, right.isbns)) return "titles";
  if (!author) return undefined;
  return [...left.titles].some((title) => [...right.titles].some((other) => closeTitles(title, other))) ? "titles" : undefined;
}

export const distinctKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** `distinct`: pairs of files, by `distinctKey`, that the user said are not the same book. `dismissed`: only those. */
export function findDuplicateGroups<T extends DuplicateCandidate>(
  files: readonly T[],
  { distinct = new Set<string>(), dismissed = false }: { distinct?: ReadonlySet<string>; dismissed?: boolean } = {},
): DuplicateGroup<T>[] {
  const byBook = new Map<string, T[]>();
  for (const file of files) byBook.set(bookKeyOf(file), [...(byBook.get(bookKeyOf(file)) ?? []), file]);
  const books = [...byBook].map(([key, members]) => ({ key, files: members, traits: traitsOf(members) }));

  // Only books that share one of these can be the same.
  const blocks = new Map<string, number[]>();
  const put = (key: string, index: number) => {
    const block = blocks.get(key);
    if (block) block.push(index);
    else blocks.set(key, [index]);
  };
  const usage = new Map<string, number>();
  for (const { traits } of books) for (const name of traits.authors) usage.set(name, (usage.get(name) ?? 0) + 1);
  const starts = ({ titles }: Traits) => new Set([...titles].map((title) => title.split(" ")[0]!));
  books.forEach(({ traits }, index) => {
    for (const title of traits.titles) put(`t:${title}`, index);
    for (const isbn of traits.isbns) put(`i:${isbn}`, index);
    for (const place of traits.places) put(`p:${place}`, index);
    for (const name of traits.authors) for (const start of starts(traits)) put(`a:${name}|${start}`, index);
  });
  /** Pairs worth comparing. Of two names for an author, the rarest part of the shorter one is in the other. */
  function* candidates(): Generator<[number, number]> {
    for (const [key, block] of blocks) {
      if (key.startsWith("a:")) continue;
      for (let left = 0; left < block.length; left += 1) for (let right = left + 1; right < block.length; right += 1) yield [block[left]!, block[right]!];
    }
    for (const [index, { traits }] of books.entries()) {
      const rarest = [...traits.authors].sort((a, b) => usage.get(a)! - usage.get(b)!)[0];
      if (rarest === undefined) continue;
      for (const start of starts(traits)) for (const other of blocks.get(`a:${rarest}|${start}`) ?? []) if (other !== index) yield [index, other];
    }
  }

  const isDistinct = (left: number, right: number) =>
    books[left]!.files.some((file) => books[right]!.files.some((other) => distinct.has(distinctKey(file.id, other.id))));
  const links = new Map<number, Map<number, DuplicateDoubt | null>>();
  const link = (from: number, to: number, doubt: DuplicateDoubt | null) => links.set(from, (links.get(from) ?? new Map()).set(to, doubt));
  for (const [a, b] of candidates()) {
    if (links.get(a)?.has(b)) continue;
    const doubt = compare(books[a]!.traits, books[b]!.traits);
    if (doubt === undefined || isDistinct(a, b) !== dismissed) continue;
    link(a, b, doubt);
    link(b, a, doubt);
  }

  const taken = new Set<number>();
  const groups: DuplicateGroup<T>[] = [];
  /** A book joins the group when it is linked to all that are already sure of it. */
  const gather = (seed: number, sure: boolean) => {
    if (taken.has(seed)) return;
    const near = links.get(seed)!;
    const core = [seed];
    if (sure) {
      for (const [other, doubt] of near) if (doubt === null && !taken.has(other) && core.every((member) => links.get(member)?.get(other) === null)) core.push(other);
      if (core.length < 2) return;
    }
    const doubtful = [...near].filter(([other, doubt]) => !core.includes(other) && !taken.has(other) && (doubt !== null || !sure)
      && core.every((member) => links.get(member)?.has(other)));
    if (core.length + doubtful.length < 2) return;
    const members: DuplicateBook<T>[] = [
      ...core.map((index) => ({ key: books[index]!.key, files: books[index]!.files, doubt: null })),
      ...doubtful.map(([index, doubt]) => ({ key: books[index]!.key, files: books[index]!.files, doubt })),
    ];
    for (const index of [...core, ...doubtful.map(([other]) => other)]) taken.add(index);
    groups.push({
      key: members.map((book) => book.key).sort().join("|"), sure, books: members,
      doubts: [...new Set(members.flatMap((book) => book.doubt ?? []))],
    });
  };
  for (const seed of links.keys()) gather(seed, true);
  for (const seed of links.keys()) gather(seed, false);

  const titleOf = (group: DuplicateGroup<T>) => normalizeDuplicateTitle(group.books[0]!.files[0]!.title, group.books[0]!.files[0]!.fileType);
  return groups.sort((left, right) => Number(right.sure) - Number(left.sure) || titleOf(left).localeCompare(titleOf(right)));
}
