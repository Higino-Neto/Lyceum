/**
 * Text quote anchoring for plain text (web articles). A passage is stored as
 * the quoted text plus a little context on each side, so it can be found
 * again even when the page markup changes; the original offset only breaks
 * ties between repeated quotes.
 */

export interface TextQuote {
  quote: string;
  prefix: string;
  suffix: string;
  start?: number;
}

const CONTEXT = 32;

export function createTextQuote(text: string, start: number, end: number): TextQuote {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(text.length, Math.max(start, end));
  return {
    quote: text.slice(from, to),
    prefix: text.slice(Math.max(0, from - CONTEXT), from),
    suffix: text.slice(to, to + CONTEXT),
    start: from,
  };
}

function commonSuffixLength(a: string, b: string): number {
  let length = 0;
  while (length < a.length && length < b.length && a[a.length - 1 - length] === b[b.length - 1 - length]) length += 1;
  return length;
}

function commonPrefixLength(a: string, b: string): number {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) length += 1;
  return length;
}

/** Finds a quote in `text`; returns its offsets or null when it is gone. */
export function locateTextQuote(text: string, selector: TextQuote): { start: number; end: number } | null {
  const { quote } = selector;
  if (!quote) return null;
  let best: { start: number; score: number } | null = null;
  let index = text.indexOf(quote);
  while (index !== -1) {
    const before = text.slice(Math.max(0, index - selector.prefix.length), index);
    const after = text.slice(index + quote.length, index + quote.length + selector.suffix.length);
    let score = commonSuffixLength(before, selector.prefix) + commonPrefixLength(after, selector.suffix);
    if (selector.start !== undefined) score -= Math.min(10, Math.abs(index - selector.start) / 500);
    if (!best || score > best.score) best = { start: index, score };
    index = text.indexOf(quote, index + 1);
  }
  return best ? { start: best.start, end: best.start + quote.length } : null;
}
