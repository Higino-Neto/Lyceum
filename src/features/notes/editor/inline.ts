export type InlineType = "bold" | "italic" | "code" | "link";

/** A formatted stretch of a line: `open` and `close` are how many letters its marks take. */
export interface InlineSpan {
  type: InlineType;
  from: number;
  to: number;
  open: number;
  close: number;
}

const CODE = /`([^`\n]+)`/g;
const LINK = /\[\[([^[\]\n|]+)(\|[^[\]\n]*)?\]\]/g;
const BOLD = /(\*\*|__)(?=\S)(.*?\S)\1(?![*_])/g;
const ITALIC = /(?<![\w*])\*(?=[^\s*])([^*\n]*[^\s*]|[^\s*])\*(?![\w*])|(?<!\w)_(?=[^\s_])([^_\n]*[^\s_]|[^\s_])_(?!\w)/g;

/** Where a line is bold, italic, code or a link to another note. */
export function inlineSpans(text: string, offset = 0): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let left = text;
  // What has been read becomes plain letters, so that it can be inside of something else.
  const take = (pattern: RegExp, read: (match: RegExpMatchArray) => InlineSpan) => {
    left = left.replace(pattern, (...args: unknown[]) => {
      const groups = args.slice(0, args.findIndex((arg) => typeof arg === "number")) as string[];
      const match = Object.assign(groups, { index: args[groups.length] as number }) as unknown as RegExpMatchArray;
      spans.push(read(match));
      return "x".repeat(groups[0]!.length);
    });
  };
  const span = (type: InlineType, match: RegExpMatchArray, open: number, close: number): InlineSpan => {
    const from = offset + (match.index ?? 0);
    return { type, from, to: from + match[0].length, open, close };
  };
  take(CODE, (match) => span("code", match, 1, 1));
  take(LINK, (match) => span("link", match, match[2] && match[2].length > 1 ? match[1]!.length + 3 : 2, match[2] === "|" ? 3 : 2));
  take(BOLD, (match) => {
    const inside = offset + (match.index ?? 0) + 2;
    spans.push(...inlineSpans(match[2]!, inside).filter(({ type }) => type === "italic"));
    return span("bold", match, 2, 2);
  });
  take(ITALIC, (match) => span("italic", match, 1, 1));
  return spans.sort((a, b) => a.from - b.from || b.to - a.to);
}

export type LineKind = "text" | "bullet" | "number" | "heading" | "quote";

const BLOCK = /^(\s{0,8})(?:([-*+])(\s+)|(\d{1,3}[.)])(\s+)|(#{1,6})(\s+)|(>)(\s?))/;

/** What a line is, and how many letters say so before its text begins. */
export function lineBlock(text: string): { kind: LineKind; indent: number; marker: number } {
  const match = BLOCK.exec(text);
  if (!match) return { kind: "text", indent: 0, marker: 0 };
  const kind = match[2] ? "bullet" : match[4] ? "number" : match[6] ? "heading" : "quote";
  return { kind, indent: match[1]!.length, marker: match[0].length };
}
