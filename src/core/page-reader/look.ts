/**
 * How the reader wants the pages of a book that is not a PDF. The page engine
 * (lyceum-reader, Rust) sets the text again for every look; zoom only magnifies
 * the sheet and is not part of it.
 */
export const PAGE_FONTS = ["book", "serif", "literata", "sans", "atkinson", "dyslexic"] as const;
export type PageFont = (typeof PAGE_FONTS)[number];
export const PAGE_MARGINS = ["narrow", "normal", "wide"] as const;
export type PageMargin = (typeof PAGE_MARGINS)[number];
export const PAGE_SPACINGS = ["book", "compact", "relaxed", "loose"] as const;
export type PageSpacing = (typeof PAGE_SPACINGS)[number];
export const PAGE_ALIGNMENTS = ["book", "justify", "left"] as const;
export type PageAlignment = (typeof PAGE_ALIGNMENTS)[number];
export const PAGE_PAPERS = ["white", "cream", "dark", "black"] as const;
export type PagePaper = (typeof PAGE_PAPERS)[number];

export interface PageLook {
  /** Points, of the letters most of the text has. */
  fontSize: number;
  font: PageFont;
  margin: PageMargin;
  spacing: PageSpacing;
  alignment: PageAlignment;
  paper: PagePaper;
}

export const MIN_FONT_SIZE = 7;
export const MAX_FONT_SIZE = 28;

export const DEFAULT_PAGE_LOOK: PageLook = {
  fontSize: 11,
  font: "book",
  margin: "normal",
  spacing: "book",
  alignment: "book",
  paper: "white",
};

/** Printed on the page itself, so they do not follow the app's theme. */
export const PAPER_COLORS: Record<PagePaper, { paper: string; ink: string }> = {
  white: { paper: "#ffffff", ink: "#000000" },
  cream: { paper: "#f6eedc", ink: "#3b2f24" },
  dark: { paper: "#1d1d20", ink: "#d4d4d8" },
  black: { paper: "#000000", ink: "#b4b4ba" },
};

const MARGIN_POINTS: Record<PageMargin, number> = { narrow: 28, normal: 48, wide: 76 };
const LINE_HEIGHTS: Record<PageSpacing, number | null> = { book: null, compact: 1.25, relaxed: 1.55, loose: 1.85 };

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
    margin: MARGIN_POINTS[look.margin],
    lineHeight: LINE_HEIGHTS[look.spacing],
    justify: look.alignment === "book" ? null : look.alignment === "justify",
    ...PAPER_COLORS[look.paper],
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

/** Any stored or received value as a valid look. */
export function normalizePageLook(value: unknown): PageLook {
  const from = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof PageLook, unknown>>;
  const size = typeof from.fontSize === "number" && Number.isFinite(from.fontSize) ? from.fontSize : DEFAULT_PAGE_LOOK.fontSize;
  return {
    fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(size))),
    font: oneOf(PAGE_FONTS, from.font, DEFAULT_PAGE_LOOK.font),
    margin: oneOf(PAGE_MARGINS, from.margin, DEFAULT_PAGE_LOOK.margin),
    spacing: oneOf(PAGE_SPACINGS, from.spacing, DEFAULT_PAGE_LOOK.spacing),
    alignment: oneOf(PAGE_ALIGNMENTS, from.alignment, DEFAULT_PAGE_LOOK.alignment),
    paper: oneOf(PAGE_PAPERS, from.paper, DEFAULT_PAGE_LOOK.paper),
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
