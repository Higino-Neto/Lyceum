/**
 * Page text for search and highlighting, independent of any viewer.
 *
 * A page's text is its text items joined in order (a space after items that
 * end a line). Search runs on a normalized copy (lower case, accents and
 * ligatures folded, so "acao" finds "ação"), with a map back to the item and
 * character each normalized character came from.
 */
export interface PageTextItem { str: string; hasEOL?: boolean }

export interface NormalizedPageText {
  text: string;
  /** For each character of `text`: [item index, character index in that item], or [-1, -1] for an inserted space. */
  origin: Array<[number, number]>;
}

export function foldCharacter(char: string) {
  return char.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function normalizePageText(items: PageTextItem[]): NormalizedPageText {
  let text = "";
  const origin: Array<[number, number]> = [];
  items.forEach((item, itemIndex) => {
    let offset = 0;
    for (const char of item.str) {
      const folded = foldCharacter(char);
      for (const part of folded) {
        text += /\s/.test(part) ? " " : part;
        origin.push([itemIndex, offset]);
      }
      offset += char.length;
    }
    if (item.hasEOL && !/\s$/.test(item.str)) {
      text += " ";
      origin.push([-1, -1]);
    }
  });
  return { text, origin };
}

export function normalizeQuery(query: string) {
  return [...query.trim()].map(foldCharacter).join("").replace(/\s+/g, " ");
}

/** Start/end offsets (in normalized text) of every occurrence. */
export function findInText(text: string, query: string): Array<[number, number]> {
  const matches: Array<[number, number]> = [];
  if (!query) return matches;
  // Line breaks in a PDF are spaces in the joined text; a hyphen at a line end may hide one.
  let from = 0;
  for (;;) {
    const index = text.indexOf(query, from);
    if (index < 0) break;
    matches.push([index, index + query.length]);
    from = index + Math.max(1, query.length);
  }
  return matches;
}

/** Ranges per text item covered by a match: item index → [start, end) in that item's string. */
export function matchItemRanges(normalized: NormalizedPageText, start: number, end: number) {
  const ranges = new Map<number, [number, number]>();
  for (let index = start; index < end; index += 1) {
    const [item, offset] = normalized.origin[index] || [-1, -1];
    if (item < 0) continue;
    const current = ranges.get(item);
    if (!current) ranges.set(item, [offset, offset + 1]);
    else current[1] = Math.max(current[1], offset + 1);
  }
  return ranges;
}
