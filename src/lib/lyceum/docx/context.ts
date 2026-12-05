import type { OpcPackage, Relationship } from "./opc";
import type { CssRegistry, FontInfo } from "./css";
import type { Numbering } from "./numbering";
import type { RunProps, ParaProps, StyleSheet, CellProps } from "./styles";
import type { DocxTheme } from "./theme";
import { attr, child, children, numAttr, onOff, val } from "./xml";
import { measureToPt } from "./units";

export interface DocxResource {
  href: string;
  mediaType: string;
  data: Uint8Array;
  isCover?: boolean;
}

export interface DocxSettings {
  defaultTabStopPt: number;
  evenAndOddHeaders: boolean;
  footnoteFormat: string;
  footnoteStart: number;
  endnoteFormat: string;
  endnoteStart: number;
  themeLanguage?: string;
  mirrorMargins: boolean;
  gutterAtTop: boolean;
}

export interface PageMargins {
  topPt: number;
  rightPt: number;
  bottomPt: number;
  leftPt: number;
  headerPt: number;
  footerPt: number;
  gutterPt: number;
}

export interface SectionColumns {
  count: number;
  spacePt: number;
  separator: boolean;
  widthsPt?: number[];
}

export interface HeaderFooterRefs {
  default?: string;
  first?: string;
  even?: string;
}

export interface SectionLayout {
  index: number;
  pageWidthPt: number;
  pageHeightPt: number;
  landscape: boolean;
  margins: PageMargins;
  columns: SectionColumns;
  /** nextPage, continuous, evenPage, oddPage, nextColumn. */
  breakType: string;
  titlePage: boolean;
  /** Relationship ids into the main part, already inherited from earlier sections. */
  headers: HeaderFooterRefs;
  footers: HeaderFooterRefs;
  pageNumberStart?: number;
  pageNumberFormat?: string;
  verticalAlign?: string;
  bidi: boolean;
  textWidthPt: number;
  textHeightPt: number;
}

export interface NoteBody {
  key: string;
  kind: "footnote" | "endnote";
  id: string;
  label: string;
  html: string;
}

export interface FieldState {
  instruction: string;
  phase: "code" | "result";
  type: string;
  href?: string;
  suppress: boolean;
  emitted: boolean;
}

export interface DocxStats {
  paragraphs: number;
  tables: number;
  images: number;
  equations: number;
  textBoxes: number;
  charts: number;
  shapes: number;
  footnotes: number;
  endnotes: number;
  fields: number;
  unsupportedImages: number;
  convertedImages: number;
  embeddedFonts: number;
}

export interface RenderContext {
  opc: OpcPackage;
  mainPart: string;
  theme: DocxTheme;
  sheet: StyleSheet;
  numbering: Numbering;
  fonts: Map<string, FontInfo>;
  settings: DocxSettings;
  css: CssRegistry;
  baseSizePt: number;
  baseFont?: string;
  baseRun: RunProps;
  resources: DocxResource[];
  imageByPart: Map<string, DocxResource | null>;
  footnotes: Map<string, Element>;
  endnotes: Map<string, Element>;
  notes: Map<string, NoteBody>;
  footnoteCount: number;
  endnoteCount: number;
  fieldStack: FieldState[];
  usedIds: Set<string>;
  bookmarkIds: Map<string, string>;
  warnings: Set<string>;
  stats: DocxStats;
  sections: SectionLayout[];
  documentLanguage?: string;
  idCounter: number;
  /** Sections holding full-page pictures (covers), positioned over the page in print. */
  fullPageSections: Set<number>;
}

export interface TableCellStyle {
  pPr: ParaProps;
  rPr: RunProps;
  tcPr: CellProps;
}

/** Where a block of content lives: the part (for relationships) and nesting. */
export interface RenderScope {
  ctx: RenderContext;
  part: string;
  rels: Map<string, Relationship>;
  section: SectionLayout;
  /** "header" renders PAGE fields as print placeholders and images inline. */
  mode: "body" | "header" | "note" | "textbox";
  cell?: TableCellStyle;
  noteSink?: string[];
  /** Width available to content, in points (shrinks inside cells/boxes). */
  widthPt: number;
}

export function emptyStats(): DocxStats {
  return {
    paragraphs: 0, tables: 0, images: 0, equations: 0, textBoxes: 0, charts: 0, shapes: 0,
    footnotes: 0, endnotes: 0, fields: 0, unsupportedImages: 0, convertedImages: 0, embeddedFonts: 0,
  };
}

export function parseSettings(document: Document | null): DocxSettings {
  const root = document?.documentElement;
  const tab = measureToPt(val(root, "defaultTabStop"));
  const footnotePr = child(root, "footnotePr");
  const endnotePr = child(root, "endnotePr");
  return {
    defaultTabStopPt: tab && tab > 0 ? tab : 36,
    evenAndOddHeaders: onOff(root, "evenAndOddHeaders") ?? false,
    footnoteFormat: val(footnotePr, "numFmt") ?? "decimal",
    footnoteStart: numAttr(child(footnotePr, "numStart"), "val") ?? 1,
    endnoteFormat: val(endnotePr, "numFmt") ?? "lowerRoman",
    endnoteStart: numAttr(child(endnotePr, "numStart"), "val") ?? 1,
    themeLanguage: val(root, "themeFontLang"),
    mirrorMargins: onOff(root, "mirrorMargins") ?? false,
    gutterAtTop: onOff(root, "gutterAtTop") ?? false,
  };
}

export interface EmbeddedFontRef {
  name: string;
  relationshipId: string;
  fontKey?: string;
  weight: "normal" | "bold";
  style: "normal" | "italic";
}

export function parseFontTable(document: Document | null): { fonts: Map<string, FontInfo>; embedded: EmbeddedFontRef[] } {
  const fonts = new Map<string, FontInfo>();
  const embedded: EmbeddedFontRef[] = [];
  for (const font of children(document?.documentElement, "font")) {
    const name = attr(font, "name");
    if (!name) continue;
    fonts.set(name, {
      family: val(font, "family"),
      pitch: val(font, "pitch"),
      altName: val(font, "altName"),
    });
    const variants: Array<[string, EmbeddedFontRef["weight"], EmbeddedFontRef["style"]]> = [
      ["embedRegular", "normal", "normal"],
      ["embedBold", "bold", "normal"],
      ["embedItalic", "normal", "italic"],
      ["embedBoldItalic", "bold", "italic"],
    ];
    for (const [localName, weight, style] of variants) {
      const node = child(font, localName);
      const relationshipId = attr(node, "id");
      if (node && relationshipId) embedded.push({ name, relationshipId, fontKey: attr(node, "fontKey"), weight, style });
    }
  }
  return { fonts, embedded };
}

const DEFAULT_PAGE = { widthPt: 612, heightPt: 792 };

export function parseSection(sectPr: Element | undefined, index: number, previous: SectionLayout | undefined): SectionLayout {
  const pgSz = child(sectPr, "pgSz");
  const pgMar = child(sectPr, "pgMar");
  let width = measureToPt(attr(pgSz, "w")) ?? previous?.pageWidthPt ?? DEFAULT_PAGE.widthPt;
  let height = measureToPt(attr(pgSz, "h")) ?? previous?.pageHeightPt ?? DEFAULT_PAGE.heightPt;
  const landscape = attr(pgSz, "orient") === "landscape" || width > height;
  // Some producers write orient="landscape" with portrait w/h.
  if (attr(pgSz, "orient") === "landscape" && width < height) [width, height] = [height, width];
  const margin = (name: string, fallback: number) => {
    const value = measureToPt(attr(pgMar, name));
    return value === undefined ? fallback : Math.abs(value);
  };
  const margins: PageMargins = {
    topPt: margin("top", previous?.margins.topPt ?? 72),
    rightPt: margin("right", previous?.margins.rightPt ?? 90),
    bottomPt: margin("bottom", previous?.margins.bottomPt ?? 72),
    leftPt: margin("left", previous?.margins.leftPt ?? 90),
    headerPt: margin("header", previous?.margins.headerPt ?? 36),
    footerPt: margin("footer", previous?.margins.footerPt ?? 36),
    gutterPt: margin("gutter", previous?.margins.gutterPt ?? 0),
  };
  const cols = child(sectPr, "cols");
  const columnWidths = children(cols, "col").map((col) => measureToPt(attr(col, "w")) ?? 0).filter((value) => value > 0);
  const columns: SectionColumns = {
    count: Math.max(1, numAttr(cols, "num") ?? (columnWidths.length || 1)),
    spacePt: measureToPt(attr(cols, "space")) ?? 36,
    separator: attr(cols, "sep") === "1" || attr(cols, "sep") === "true" || attr(cols, "sep") === "on",
    widthsPt: attr(cols, "equalWidth") === "0" && columnWidths.length ? columnWidths : undefined,
  };
  const refs = (localName: string, inherited: HeaderFooterRefs | undefined): HeaderFooterRefs => {
    const result: HeaderFooterRefs = { ...inherited };
    for (const reference of children(sectPr, localName)) {
      const type = (attr(reference, "type") ?? "default") as keyof HeaderFooterRefs;
      const id = attr(reference, "id");
      if (id && (type === "default" || type === "first" || type === "even")) result[type] = id;
    }
    return result;
  };
  const pgNumType = child(sectPr, "pgNumType");
  const textWidth = Math.max(72, width - margins.leftPt - margins.rightPt - margins.gutterPt);
  const textHeight = Math.max(72, height - margins.topPt - margins.bottomPt);
  return {
    index,
    pageWidthPt: width,
    pageHeightPt: height,
    landscape,
    margins,
    columns,
    breakType: val(sectPr, "type") ?? "nextPage",
    titlePage: onOff(sectPr, "titlePg") ?? false,
    headers: refs("headerReference", previous?.headers),
    footers: refs("footerReference", previous?.footers),
    pageNumberStart: numAttr(pgNumType, "start"),
    pageNumberFormat: attr(pgNumType, "fmt"),
    verticalAlign: val(sectPr, "vAlign"),
    bidi: onOff(sectPr, "bidi") ?? false,
    textWidthPt: textWidth,
    textHeightPt: textHeight,
  };
}

/** Section properties in document order (each paragraph-level sectPr ends one). */
export function collectSections(body: Element | undefined): SectionLayout[] {
  const sections: SectionLayout[] = [];
  const visit = (container: Element | undefined) => {
    for (const node of children(container)) {
      if (node.localName === "p") {
        const sectPr = child(child(node, "pPr"), "sectPr");
        if (sectPr) sections.push(parseSection(sectPr, sections.length, sections[sections.length - 1]));
      } else if (node.localName === "sdt") {
        visit(child(node, "sdtContent"));
      } else if (node.localName === "customXml") {
        visit(node);
      }
    }
  };
  visit(body);
  sections.push(parseSection(child(body, "sectPr"), sections.length, sections[sections.length - 1]));
  // Header references are inherited from the previous section only when the
  // section does not define its own; parseSection already did that forward.
  return sections;
}

/** A valid, unique HTML id for a bookmark or generated anchor. */
export function uniqueId(ctx: RenderContext, raw: string): string {
  let base = raw.normalize("NFKD").replace(/[^\w.-]/g, "-").replace(/^[^a-zA-Z_]+/, "");
  if (!base) base = `id-${++ctx.idCounter}`;
  let candidate = base;
  let suffix = 2;
  while (ctx.usedIds.has(candidate)) candidate = `${base}-${suffix++}`;
  ctx.usedIds.add(candidate);
  return candidate;
}

export function bookmarkId(ctx: RenderContext, name: string): string {
  const existing = ctx.bookmarkIds.get(name);
  if (existing) return existing;
  const id = uniqueId(ctx, name);
  ctx.bookmarkIds.set(name, id);
  return id;
}
