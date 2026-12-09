import type { Line } from "./types";

const KNOWN_PREFIXES = /(?:anti|pre|pré|pos|pós|ex|vice|co|auto|semi)-$/i;

export function normalizeText(text: string) {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([,.;:!?%])/g, "$1")
    .replace(/([(¿¡])\s+/g, "$1")
    .trim();
}

export function sanitizeXmlText(value: string) {
  let sanitized = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    const allowed = codePoint === 0x9
      || codePoint === 0xa
      || codePoint === 0xd
      || (codePoint >= 0x20 && codePoint <= 0xd7ff)
      || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    sanitized += allowed ? character : "\ufffd";
  }
  return sanitized;
}

const WORD = /[\p{L}\p{M}]+(?:[-\u2010][\p{L}\p{M}]+)*/gu;

/** Lower-cased word counts over every line of the document. */
export function buildVocabulary(lines: Iterable<Line>) {
  const vocabulary = new Map<string, number>();
  for (const line of lines) {
    for (const match of line.text.matchAll(WORD)) {
      const word = match[0].toLowerCase();
      vocabulary.set(word, (vocabulary.get(word) ?? 0) + 1);
    }
  }
  return vocabulary;
}

/**
 * Whether a line-end hyphen is a typesetting break (remove it) or part of
 * the word (keep it). The document's own vocabulary decides first: the
 * joined word or the hyphenated compound seen elsewhere. Without evidence a
 * hyphen at the right margin before a lower-case continuation is a break.
 */
export function shouldRemoveTerminalHyphen(current: Line, next: Line, columnRight: number, columnWidth: number, vocabulary?: Map<string, number>) {
  const left = /([\p{L}\p{M}]+)[-\u2010\u00ad]$/u.exec(current.text.trimEnd())?.[1];
  if (!left) return false;
  const right = /^([\p{L}\p{M}]+)/u.exec(next.text.trim())?.[1];
  if (!right) return false;
  if (current.text.trimEnd().endsWith("\u00ad")) return true;
  if (vocabulary) {
    const joined = vocabulary.get(`${left}${right}`.toLowerCase()) ?? 0;
    const compound = vocabulary.get(`${left}-${right}`.toLowerCase()) ?? 0;
    if (joined > 0 && joined >= compound) return true;
    if (compound > 0) return false;
  }
  if (!/^\p{Ll}/u.test(right)) return false;
  if (!vocabulary && KNOWN_PREFIXES.test(current.text.trim())) return false;
  return current.right >= columnRight - columnWidth * 0.12;
}

export function joinParagraphLines(lines: Line[], columnRight: number, columnWidth: number, vocabulary?: Map<string, number>) {
  let text = "";

  lines.forEach((line, index) => {
    const cleanLine = normalizeText(line.text);
    if (index === 0) {
      text = cleanLine;
      return;
    }

    const previous = lines[index - 1];
    // Across a page or column break the margin test does not apply.
    const sameColumn = previous.pageNumber === line.pageNumber && line.bbox.y0 > previous.bbox.y0;
    if (shouldRemoveTerminalHyphen(previous, line, sameColumn ? columnRight : previous.right, columnWidth, vocabulary)) {
      text = text.replace(/[-\u2010\u00ad]\s*$/, "") + cleanLine;
      return;
    }
    // A compound split at its own hyphen ("Under-" + "world") stays joined.
    if (/\p{L}[-\u2010]$/u.test(text) && /^\p{L}/u.test(cleanLine)) {
      text += cleanLine;
      return;
    }

    text += ` ${cleanLine}`;
  });

  return normalizeText(text);
}

export function escapeXml(value: string) {
  return sanitizeXmlText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
