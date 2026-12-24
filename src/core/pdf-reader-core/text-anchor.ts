/**
 * Finds a quoted passage in the text of a page whose layout changes: only
 * letters and digits count, so spaces, hyphens at the end of a line, ligatures
 * and quotation marks never keep a passage from being found.
 */
export interface PageLetters {
  text: string;
  /** For each letter, its index in the original text. */
  offsets: number[];
}

const LETTER = /[\p{L}\p{N}]/u;

export function pageLetters(source: string): PageLetters {
  let text = "";
  const offsets: number[] = [];
  let index = 0;
  for (const char of source) {
    for (const part of char.normalize("NFKC").toLowerCase()) {
      if (LETTER.test(part)) {
        text += part;
        for (let unit = 0; unit < part.length; unit += 1) offsets.push(index);
      }
    }
    index += char.length;
  }
  return { text, offsets };
}

/** Letters [start, end) of the page that belong to a passage. */
export interface PassageMatch {
  start: number;
  end: number;
  /** Letters of the passage already seen when this page ends. */
  until: number;
}

/** Fewer letters than this at the edge of a page are taken for a coincidence. */
const MIN_EDGE = 6;

/** Every place where a passage is, or begins at the end of this page. */
export function findPassage(page: string, passage: string): PassageMatch[] {
  if (!passage) return [];
  const matches: PassageMatch[] = [];
  for (let at = page.indexOf(passage); at >= 0; at = page.indexOf(passage, at + 1)) {
    matches.push({ start: at, end: at + passage.length, until: passage.length });
  }
  if (matches.length > 0) return matches;
  for (let size = Math.min(page.length, passage.length - 1); size >= MIN_EDGE; size -= 1) {
    if (page.endsWith(passage.slice(0, size))) {
      return [{ start: page.length - size, end: page.length, until: size }];
    }
  }
  return [];
}

/** The rest of a passage that began on an earlier page, or null. */
export function continuePassage(page: string, passage: string, from: number): PassageMatch | null {
  const rest = passage.slice(from);
  if (!rest || !page) return null;
  if (page.startsWith(rest)) return { start: 0, end: rest.length, until: passage.length };
  if (rest.startsWith(page)) return { start: 0, end: page.length, until: from + page.length };
  return null;
}
