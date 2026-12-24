/**
 * How the reader wants the pages of a book that is not a PDF. The page engine
 * (lyceum-reader, Rust) sets the text again for every look; zoom only magnifies
 * the sheet and is not part of it.
 */
export const PAGE_FONTS = ["book", "serif", "literata", "sans", "atkinson", "dyslexic"] as const;
export type PageFont = (typeof PAGE_FONTS)[number];
export const PAGE_ALIGNMENTS = ["book", "justify", "left"] as const;
export type PageAlignment = (typeof PAGE_ALIGNMENTS)[number];
export const PAGE_PAPERS = ["white", "cream", "gray", "dark", "black"] as const;
export type NamedPaper = (typeof PAGE_PAPERS)[number];
/** One of ours, or a colour of the reader's ("#rrggbb"). */
export type PagePaper = NamedPaper | `#${string}`;

export interface PageLook {
  /** Points, of the letters most of the text has. */
  fontSize: number;
  font: PageFont;
  /** Points from the edge of the sheet to the text. */
  margin: number;
  /** Times the size of the letters; null as the book has it. */
  lineHeight: number | null;
  alignment: PageAlignment;
  paper: PagePaper;
}

export const MIN_FONT_SIZE = 7;
export const MAX_FONT_SIZE = 28;
export const MIN_MARGIN = 24;
export const MAX_MARGIN = 110;
export const MIN_LINE_HEIGHT = 1.1;
export const MAX_LINE_HEIGHT = 2.2;

export const DEFAULT_PAGE_LOOK: PageLook = {
  fontSize: 11,
  font: "book",
  margin: 48,
  lineHeight: null,
  alignment: "book",
  paper: "white",
};

/** Printed on the page itself, so they do not follow the app's theme. */
const PAPER_COLORS: Record<NamedPaper, { paper: string; ink: string }> = {
  white: { paper: "#ffffff", ink: "#000000" },
  cream: { paper: "#f6eedc", ink: "#3b2f24" },
  gray: { paper: "#dcdcdc", ink: "#1f1f22" },
  dark: { paper: "#1d1d20", ink: "#d4d4d8" },
  black: { paper: "#000000", ink: "#b4b4ba" },
};

const CUSTOM_PAPER = /^#[0-9a-f]{6}$/i;

/** Bright enough for dark letters. */
export function isLightPaper(paper: string): boolean {
  const channel = (at: number) => parseInt(paper.slice(at, at + 2), 16);
  return channel(1) * 0.299 + channel(3) * 0.587 + channel(5) * 0.114 > 140;
}

export function paperColors(paper: PagePaper): { paper: string; ink: string } {
  if (paper in PAPER_COLORS) return PAPER_COLORS[paper as NamedPaper];
  return { paper, ink: isLightPaper(paper) ? "#1f1f22" : "#d4d4d8" };
}

export function normalizePaper(value: unknown): PagePaper {
  return typeof value === "string" && CUSTOM_PAPER.test(value)
    ? value.toLowerCase() as PagePaper
    : oneOf(PAGE_PAPERS, value, "white");
}

/** Words used before 1.29, when there were three of each. */
const OLD_MARGINS: Record<string, number> = { narrow: 28, normal: 48, wide: 76 };
const OLD_SPACINGS: Record<string, number> = { compact: 1.25, relaxed: 1.55, loose: 1.85 };

/** The look in the engine's words. */
export interface EngineLook {
  fontSize: number;
  font: string;
  margin: number;
  lineHeight: number | null;
  justify: boolean | null;
  paper: string;
  ink: string;
}

export function engineLook(look: PageLook): EngineLook {
  return {
    fontSize: look.fontSize,
    font: look.font,
    margin: look.margin,
    lineHeight: look.lineHeight,
    justify: look.alignment === "book" ? null : look.alignment === "justify",
    ...paperColors(look.paper),
  };
}

/** One step of the size buttons: finer for small letters, where it shows more. */
export function stepFontSize(size: number, direction: 1 | -1): number {
  const step = (direction === 1 ? size >= 16 : size > 16) ? 2 : 1;
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size + direction * step));
}

function oneOf<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.includes(value as T) ? (value as T) : fallback;
}

export function sameLook(a: PageLook, b: PageLook): boolean {
  return (Object.keys(DEFAULT_PAGE_LOOK) as (keyof PageLook)[]).every((key) => a[key] === b[key]);
}

/** Any stored or received value as a valid look. */
export function normalizePageLook(value: unknown): PageLook {
  const from = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof PageLook | "spacing", unknown>>;
  const size = typeof from.fontSize === "number" && Number.isFinite(from.fontSize) ? from.fontSize : DEFAULT_PAGE_LOOK.fontSize;
  const margin = typeof from.margin === "string" ? OLD_MARGINS[from.margin] : from.margin;
  const lineHeight = typeof from.spacing === "string" ? OLD_SPACINGS[from.spacing] : from.lineHeight;
  return {
    fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(size))),
    font: oneOf(PAGE_FONTS, from.font, DEFAULT_PAGE_LOOK.font),
    margin: typeof margin === "number" && Number.isFinite(margin)
      ? Math.max(MIN_MARGIN, Math.min(MAX_MARGIN, Math.round(margin)))
      : DEFAULT_PAGE_LOOK.margin,
    lineHeight: typeof lineHeight === "number" && Number.isFinite(lineHeight)
      ? Math.max(MIN_LINE_HEIGHT, Math.min(MAX_LINE_HEIGHT, Math.round(lineHeight * 20) / 20))
      : null,
    alignment: oneOf(PAGE_ALIGNMENTS, from.alignment, DEFAULT_PAGE_LOOK.alignment),
    paper: normalizePaper(from.paper),
  };
}

export interface PageSpot {
  /** 0-based. */
  page: number;
  /** The line there, in points from the top of the page. */
  top: number;
  bottom: number;
}

export interface SetPages {
  /** lyceum-pdf:// address of the new pages. */
  url: string;
  pages: number;
  /** Every page is a picture (a comic): only the paper would change nothing. */
  pictures: boolean;
  /** For each page, the page a printed edition would have, the same in any look. */
  printed: number[];
  place: string;
  spot: PageSpot;
  milliseconds: number;
}

const PLACE = /^\d{1,7}:\d{1,10}$/;

/** A place in the text, "chapter:letters", or the beginning. */
export function normalizePlace(value: unknown): string {
  return typeof value === "string" && PLACE.test(value) ? value : "0:0";
}

/** Files the engine opens. PDFs keep their own pages; the rest goes to the usual readers. */
const READABLE = /\.(?:epub|azw3|azw4|mobi|azw|prc|kfx|docx|docm|odt|rtf|fb2|fb2\.zip|fbz|cbz|cbr|html?|xhtml|htmlz|txt|md|markdown)$/i;

export function hasSettablePages(fileName: string | null | undefined): boolean {
  return Boolean(fileName && READABLE.test(fileName));
}
