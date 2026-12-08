/**
 * Text-boundary helpers for selection gestures (double click = word, triple
 * click = sentence). Pure string logic, shared by the PDF overlay.
 */

const SENTENCE_END = new Set([".", "!", "?", "…", "。", "！", "？"]);
const CLOSERS = new Set(['"', "'", "”", "’", "»", ")", "]"]);
const SPACE = /\s/;

export interface TextBounds {
  start: number;
  end: number;
}

function isSentenceBreak(text: string, index: number, lineStarts?: ReadonlySet<number>): boolean {
  // `index` points at a terminator; it ends a sentence when followed by
  // whitespace (or the end, or a line break) after any closing quotes.
  let cursor = index + 1;
  while (cursor < text.length && CLOSERS.has(text[cursor]!) && !lineStarts?.has(cursor)) cursor += 1;
  if (cursor >= text.length) return true;
  const atLineStart = lineStarts?.has(cursor) ?? false;
  if (!atLineStart && !SPACE.test(text[cursor]!)) return false;
  // "e.g. the": a lowercase continuation after a period is not a sentence end.
  const next = atLineStart ? text[cursor] : text.slice(cursor).trimStart()[0];
  if (text[index] === "." && next && next !== next.toUpperCase()) return false;
  return true;
}

/**
 * Returns the sentence around `index` (inclusive-exclusive), trimmed of
 * surrounding whitespace. `lineStarts` marks offsets preceded by a visual
 * line break that the text itself does not contain (PDF text layers): a
 * terminator right before one also ends a sentence. Returns null for empty or
 * whitespace-only text.
 */
export function findSentenceBounds(text: string, index: number, lineStarts?: ReadonlySet<number>): TextBounds | null {
  if (!text.trim()) return null;
  const at = Math.max(0, Math.min(text.length - 1, index));

  let start = 0;
  for (let cursor = at - 1; cursor >= 0; cursor -= 1) {
    if (SENTENCE_END.has(text[cursor]!) && isSentenceBreak(text, cursor, lineStarts)) {
      start = cursor + 1;
      break;
    }
  }
  let end = text.length;
  for (let cursor = at; cursor < text.length; cursor += 1) {
    if (SENTENCE_END.has(text[cursor]!) && isSentenceBreak(text, cursor, lineStarts)) {
      end = cursor + 1;
      while (end < text.length && CLOSERS.has(text[end]!)) end += 1;
      break;
    }
  }
  while (start < end && SPACE.test(text[start]!)) start += 1;
  while (end > start && SPACE.test(text[end - 1]!)) end -= 1;
  return end > start ? { start, end } : null;
}
