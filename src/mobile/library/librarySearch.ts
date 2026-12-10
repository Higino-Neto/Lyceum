import { normalizeText, tokenize } from "../../features/library/model/search";
import type { MobileBook } from "../types";

/**
 * Error-tolerant library search: every typed word must match a word of the
 * title, author, series or file name, either as a prefix/substring or within
 * a small edit distance ("dostoievski" finds "Dostoiévski", "quixot" finds
 * "Quixote"). Accents and case never matter.
 */
function editDistanceWithin(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    let best = row;
    for (let column = 1; column <= b.length; column += 1) {
      const cost = a[row - 1] === b[column - 1] ? 0 : 1;
      current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + cost);
      best = Math.min(best, current[column]);
    }
    if (best > limit) return false;
    previous = current;
  }
  return previous[b.length] <= limit;
}

function tokenScore(token: string, words: string[], haystack: string): number {
  let best = 0;
  for (const word of words) {
    if (word === token) return 1;
    if (word.startsWith(token)) best = Math.max(best, 0.95);
    else if (token.length >= 3 && word.includes(token)) best = Math.max(best, 0.8);
    else if (token.length >= 4) {
      const limit = token.length >= 8 ? 2 : 1;
      if (editDistanceWithin(token, word.slice(0, token.length + limit), limit) || editDistanceWithin(token, word, limit)) best = Math.max(best, 0.65);
    }
  }
  if (!best && token.length >= 3 && haystack.includes(token)) best = 0.6;
  return best;
}

interface Indexed {
  book: MobileBook;
  words: string[];
  haystack: string;
  titleWords: Set<string>;
}

const indexCache = new WeakMap<MobileBook, Indexed>();

function indexBook(book: MobileBook): Indexed {
  const cached = indexCache.get(book);
  if (cached) return cached;
  const titleTokens = tokenize(book.title);
  const fields = [book.title, book.author ?? "", book.seriesName ?? "", book.fileName.replace(/\.[^.]+$/, ""), ...(book.tags ?? [])].join(" ");
  const haystack = normalizeText(fields).replace(/[^\p{L}\p{N}\s]/gu, " ");
  const indexed = { book, words: haystack.split(/\s+/).filter(Boolean), haystack, titleWords: new Set(titleTokens) };
  indexCache.set(book, indexed);
  return indexed;
}

export function searchBooks(books: MobileBook[], query: string): MobileBook[] {
  const tokens = tokenize(query).map((token) => token.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  if (!tokens.length) return books;
  const results: Array<{ book: MobileBook; score: number }> = [];
  for (const book of books) {
    const indexed = indexBook(book);
    let total = 0;
    let matched = true;
    for (const token of tokens) {
      const score = tokenScore(token, indexed.words, indexed.haystack);
      if (!score) {
        matched = false;
        break;
      }
      total += score + (indexed.titleWords.has(token) ? 0.1 : 0);
    }
    if (matched) results.push({ book, score: total / tokens.length });
  }
  return results.sort((a, b) => b.score - a.score || String(b.book.lastOpenedAt ?? "").localeCompare(String(a.book.lastOpenedAt ?? ""))).map((result) => result.book);
}
