import { attr, child, children, numAttr, onOff, val } from "./xml";
import { resolveColor, themeFont, HIGHLIGHT_COLORS, type DocxTheme } from "./theme";
import { eighthsToPt, halfPointsToPt, measureToPt, twipsToPt } from "./units";

/**
 * WordprocessingML style model: run, paragraph, table and cell properties,
 * the style sheet with `basedOn` inheritance, document defaults and table
 * style conditional formatting. Everything is resolved to plain values in
 * points so the CSS writer never sees OOXML units.
 */

export interface Border {
  style: string;
  widthPt: number;
  color?: string;
  spacePt: number;
}

export type BorderSide = "top" | "bottom" | "left" | "right" | "between" | "insideH" | "insideV" | "tl2br" | "tr2bl";
export type Borders = Partial<Record<BorderSide, Border | null>>;

export interface RunProps {
  bold?: boolean;
  italic?: boolean;
  underline?: string;
  underlineColor?: string;
  strike?: boolean;
  doubleStrike?: boolean;
  caps?: boolean;
  smallCaps?: boolean;
  hidden?: boolean;
  vertAlign?: "superscript" | "subscript" | "baseline";
  color?: string;
  highlight?: string;
  shading?: string;
  fontAscii?: string;
  fontEastAsia?: string;
  fontComplex?: string;
  sizePt?: number;
  sizeComplexPt?: number;
  letterSpacingPt?: number;
  positionPt?: number;
  scalePercent?: number;
  rtl?: boolean;
  lang?: string;
  langEastAsia?: string;
  langBidi?: string;
  emboss?: boolean;
  imprint?: boolean;
  outline?: boolean;
  shadow?: boolean;
  border?: Border | null;
  boldComplex?: boolean;
  italicComplex?: boolean;
  complexScript?: boolean;
  emphasisMark?: string;
}

export interface TabStop {
  kind: string;
  positionPt: number;
  leader?: string;
}

export interface FramePr {
  dropCap?: "drop" | "margin";
  lines?: number;
}

export interface ParaProps {
  align?: string;
  indentLeftPt?: number;
  indentRightPt?: number;
  firstLinePt?: number;
  hangingPt?: number;
  spacingBeforePt?: number;
  spacingAfterPt?: number;
  beforeAuto?: boolean;
  afterAuto?: boolean;
  lineValue?: number;
  lineRule?: "auto" | "exact" | "atLeast";
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  widowControl?: boolean;
  outlineLevel?: number;
  numId?: string;
  ilvl?: number;
  borders?: Borders;
  shading?: string;
  bidi?: boolean;
  contextualSpacing?: boolean;
  tabs?: TabStop[];
  frame?: FramePr;
  textDirection?: string;
  suppressAutoHyphens?: boolean;
}

export interface CellMargins {
  topPt?: number;
  bottomPt?: number;
  leftPt?: number;
  rightPt?: number;
}

export interface Width {
  type: "dxa" | "pct" | "auto" | "nil";
  value: number;
}

export interface TableProps {
  borders?: Borders;
  cellMargins?: CellMargins;
  width?: Width;
  align?: string;
  indentPt?: number;
  layout?: "fixed" | "autofit";
  shading?: string;
  styleId?: string;
  look?: TableLook;
  cellSpacingPt?: number;
  bidiVisual?: boolean;
  rowBandSize?: number;
  colBandSize?: number;
}

export interface TableLook {
  firstRow: boolean;
  lastRow: boolean;
  firstColumn: boolean;
  lastColumn: boolean;
  noHBand: boolean;
  noVBand: boolean;
}

export interface CellProps {
  borders?: Borders;
  shading?: string;
  margins?: CellMargins;
  width?: Width;
  vAlign?: string;
  gridSpan?: number;
  vMerge?: "restart" | "continue";
  hMerge?: "restart" | "continue";
  textDirection?: string;
  noWrap?: boolean;
}

export interface RowProps {
  header?: boolean;
  cantSplit?: boolean;
  heightPt?: number;
  heightRule?: string;
  gridBefore?: number;
  gridAfter?: number;
  hidden?: boolean;
}

export type ConditionalType =
  | "wholeTable" | "firstRow" | "lastRow" | "firstCol" | "lastCol"
  | "band1Vert" | "band2Vert" | "band1Horz" | "band2Horz"
  | "neCell" | "nwCell" | "seCell" | "swCell";

export interface ConditionalFormat {
  pPr: ParaProps;
  rPr: RunProps;
  tblPr: TableProps;
  tcPr: CellProps;
}

export interface Style {
  id: string;
  type: "paragraph" | "character" | "table" | "numbering";
  name: string;
  basedOn?: string;
  link?: string;
  isDefault: boolean;
  pPr: ParaProps;
  rPr: RunProps;
  tblPr: TableProps;
  trPr: RowProps;
  tcPr: CellProps;
  conditional: Map<ConditionalType, ConditionalFormat>;
  /** numbering style: the w:numPr it points to. */
}

export interface StyleSheet {
  styles: Map<string, Style>;
  defaultParagraphStyle?: string;
  defaultCharacterStyle?: string;
  defaultTableStyle?: string;
  docDefaultsRun: RunProps;
  docDefaultsPara: ParaProps;
  /** Lower-cased names → ids, for "heading 1" style lookups. */
  byName: Map<string, string>;
}

// ----- parsing ----------------------------------------------------------------

export function parseBorder(element: Element | undefined, theme: DocxTheme): Border | null | undefined {
  if (!element) return undefined;
  const style = attr(element, "val") ?? "single";
  if (style === "nil" || style === "none") return null;
  const size = numAttr(element, "sz");
  return {
    style,
    // w:sz is in eighths of a point; Word clamps to [0.25pt, 12pt].
    widthPt: Math.min(12, Math.max(0.25, size !== undefined ? eighthsToPt(size) : 0.5)),
    color: resolveColor(theme, attr(element, "color"), attr(element, "themeColor"), attr(element, "themeTint"), attr(element, "themeShade")),
    spacePt: numAttr(element, "space") ?? 0,
  };
}

export function parseBorders(element: Element | undefined, theme: DocxTheme): Borders | undefined {
  if (!element) return undefined;
  const borders: Borders = {};
  const map: Record<string, BorderSide> = {
    top: "top", bottom: "bottom", left: "left", right: "right", start: "left", end: "right",
    between: "between", insideH: "insideH", insideV: "insideV", tl2br: "tl2br", tr2bl: "tr2bl",
  };
  for (const node of children(element)) {
    const side = map[node.localName];
    if (!side) continue;
    const border = parseBorder(node, theme);
    if (border !== undefined) borders[side] = border;
  }
  return borders;
}

export function parseShading(element: Element | undefined, theme: DocxTheme): string | undefined {
  if (!element) return undefined;
  const pattern = attr(element, "val");
  const fill = resolveColor(theme, attr(element, "fill"), attr(element, "themeFill"), attr(element, "themeFillTint"), attr(element, "themeFillShade"));
  const color = resolveColor(theme, attr(element, "color"), attr(element, "themeColor"), attr(element, "themeTint"), attr(element, "themeShade"));
  if (pattern === "nil") return undefined;
  if (pattern === "solid") return color ?? "#000000";
  const percent = /^pct(\d+)$/.exec(pattern ?? "");
  if (percent && color) {
    // A percentage pattern mixes the foreground over the fill.
    return mixColors(fill ?? "#FFFFFF", color, Number(percent[1]) / 100);
  }
  return fill;
}

function mixColors(base: string, over: string, amount: number) {
  const parse = (hex: string) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const a = parse(base);
  const b = parse(over);
  return `#${a.map((channel, index) => Math.round(channel * (1 - amount) + b[index]! * amount).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function parseRunProps(rPr: Element | undefined, theme: DocxTheme): RunProps {
  const props: RunProps = {};
  if (!rPr) return props;
  const set = <K extends keyof RunProps>(key: K, value: RunProps[K] | undefined) => {
    if (value !== undefined) props[key] = value;
  };
  set("bold", onOff(rPr, "b"));
  set("boldComplex", onOff(rPr, "bCs"));
  set("italic", onOff(rPr, "i"));
  set("italicComplex", onOff(rPr, "iCs"));
  set("strike", onOff(rPr, "strike"));
  set("doubleStrike", onOff(rPr, "dstrike"));
  set("caps", onOff(rPr, "caps"));
  set("smallCaps", onOff(rPr, "smallCaps"));
  set("hidden", onOff(rPr, "vanish"));
  set("emboss", onOff(rPr, "emboss"));
  set("imprint", onOff(rPr, "imprint"));
  set("outline", onOff(rPr, "outline"));
  set("shadow", onOff(rPr, "shadow"));
  set("rtl", onOff(rPr, "rtl"));
  set("complexScript", onOff(rPr, "cs"));
  const underline = child(rPr, "u");
  if (underline) {
    props.underline = attr(underline, "val") ?? "single";
    set("underlineColor", resolveColor(theme, attr(underline, "color"), attr(underline, "themeColor"), attr(underline, "themeTint"), attr(underline, "themeShade")));
  }
  const vertical = val(rPr, "vertAlign");
  if (vertical === "superscript" || vertical === "subscript" || vertical === "baseline") props.vertAlign = vertical;
  const color = child(rPr, "color");
  if (color) {
    const resolved = resolveColor(theme, attr(color, "val"), attr(color, "themeColor"), attr(color, "themeTint"), attr(color, "themeShade"));
    // "auto" is an explicit reset to the default text color.
    props.color = resolved ?? "auto";
  }
  const highlight = val(rPr, "highlight");
  if (highlight) props.highlight = highlight === "none" ? "none" : HIGHLIGHT_COLORS[highlight];
  set("shading", parseShading(child(rPr, "shd"), theme));
  const fonts = child(rPr, "rFonts");
  if (fonts) {
    set("fontAscii", attr(fonts, "ascii") || themeFont(theme, attr(fonts, "asciiTheme")) || attr(fonts, "hAnsi") || themeFont(theme, attr(fonts, "hAnsiTheme")));
    set("fontEastAsia", attr(fonts, "eastAsia") || themeFont(theme, attr(fonts, "eastAsiaTheme")));
    set("fontComplex", attr(fonts, "cs") || themeFont(theme, attr(fonts, "cstheme")));
  }
  const size = numAttr(child(rPr, "sz"), "val");
  if (size !== undefined) props.sizePt = halfPointsToPt(size);
  const sizeComplex = numAttr(child(rPr, "szCs"), "val");
  if (sizeComplex !== undefined) props.sizeComplexPt = halfPointsToPt(sizeComplex);
  const spacing = measureToPt(val(rPr, "spacing"));
  if (spacing !== undefined) props.letterSpacingPt = spacing;
  const position = numAttr(child(rPr, "position"), "val");
  if (position !== undefined) props.positionPt = halfPointsToPt(position);
  const scale = numAttr(child(rPr, "w"), "val");
  if (scale !== undefined) props.scalePercent = scale;
  const lang = child(rPr, "lang");
  if (lang) {
    set("lang", attr(lang, "val"));
    set("langEastAsia", attr(lang, "eastAsia"));
    set("langBidi", attr(lang, "bidi"));
  }
  const border = parseBorder(child(rPr, "bdr"), theme);
  if (border !== undefined) props.border = border;
  const emphasis = val(rPr, "em");
  if (emphasis && emphasis !== "none") props.emphasisMark = emphasis;
  return props;
}

function parseTabs(element: Element | undefined): TabStop[] | undefined {
  if (!element) return undefined;
  const tabs: TabStop[] = [];
  for (const tab of children(element, "tab")) {
    const kind = attr(tab, "val") ?? "left";
    const position = measureToPt(attr(tab, "pos"));
    if (position === undefined) continue;
    tabs.push({ kind, positionPt: position, leader: attr(tab, "leader") });
  }
  return tabs;
}

export function parseParaProps(pPr: Element | undefined, theme: DocxTheme): ParaProps {
  const props: ParaProps = {};
  if (!pPr) return props;
  const jc = val(pPr, "jc");
  if (jc) props.align = jc;
  const indent = child(pPr, "ind");
  if (indent) {
    const left = measureToPt(attr(indent, "start") ?? attr(indent, "left"));
    const right = measureToPt(attr(indent, "end") ?? attr(indent, "right"));
    const firstLine = measureToPt(attr(indent, "firstLine"));
    const hanging = measureToPt(attr(indent, "hanging"));
    // *Chars attributes are in hundredths of a character width (~ font size).
    const leftChars = numAttr(indent, "startChars") ?? numAttr(indent, "leftChars");
    const firstLineChars = numAttr(indent, "firstLineChars");
    const hangingChars = numAttr(indent, "hangingChars");
    if (left !== undefined) props.indentLeftPt = left;
    else if (leftChars !== undefined) props.indentLeftPt = (leftChars / 100) * 10.5;
    if (right !== undefined) props.indentRightPt = right;
    if (hanging !== undefined) {
      props.hangingPt = hanging;
      props.firstLinePt = 0;
    } else if (hangingChars !== undefined) {
      props.hangingPt = (hangingChars / 100) * 10.5;
      props.firstLinePt = 0;
    } else if (firstLine !== undefined) {
      props.firstLinePt = firstLine;
      props.hangingPt = 0;
    } else if (firstLineChars !== undefined) {
      props.firstLinePt = (firstLineChars / 100) * 10.5;
      props.hangingPt = 0;
    }
  }
  const spacing = child(pPr, "spacing");
  if (spacing) {
    const before = measureToPt(attr(spacing, "before"));
    const after = measureToPt(attr(spacing, "after"));
    const beforeLines = numAttr(spacing, "beforeLines");
    const afterLines = numAttr(spacing, "afterLines");
    if (beforeLines !== undefined) props.spacingBeforePt = (beforeLines / 100) * 12;
    else if (before !== undefined) props.spacingBeforePt = before;
    if (afterLines !== undefined) props.spacingAfterPt = (afterLines / 100) * 12;
    else if (after !== undefined) props.spacingAfterPt = after;
    const beforeAuto = attr(spacing, "beforeAutospacing");
    const afterAuto = attr(spacing, "afterAutospacing");
    if (beforeAuto !== undefined) props.beforeAuto = beforeAuto === "1" || beforeAuto === "true" || beforeAuto === "on";
    if (afterAuto !== undefined) props.afterAuto = afterAuto === "1" || afterAuto === "true" || afterAuto === "on";
    const line = numAttr(spacing, "line");
    if (line !== undefined) {
      props.lineValue = line;
      const rule = attr(spacing, "lineRule");
      props.lineRule = rule === "exact" || rule === "atLeast" ? rule : "auto";
    }
  }
  const assign = <K extends keyof ParaProps>(key: K, value: ParaProps[K] | undefined) => {
    if (value !== undefined) props[key] = value;
  };
  assign("keepNext", onOff(pPr, "keepNext"));
  assign("keepLines", onOff(pPr, "keepLines"));
  assign("pageBreakBefore", onOff(pPr, "pageBreakBefore"));
  assign("widowControl", onOff(pPr, "widowControl"));
  assign("bidi", onOff(pPr, "bidi"));
  assign("contextualSpacing", onOff(pPr, "contextualSpacing"));
  assign("suppressAutoHyphens", onOff(pPr, "suppressAutoHyphens"));
  const outline = numAttr(child(pPr, "outlineLvl"), "val");
  if (outline !== undefined) props.outlineLevel = outline;
  const numPr = child(pPr, "numPr");
  if (numPr) {
    const numId = val(numPr, "numId");
    if (numId !== undefined) props.numId = numId;
    const ilvl = numAttr(child(numPr, "ilvl"), "val");
    if (ilvl !== undefined) props.ilvl = ilvl;
  }
  assign("borders", parseBorders(child(pPr, "pBdr"), theme));
  assign("shading", parseShading(child(pPr, "shd"), theme));
  assign("tabs", parseTabs(child(pPr, "tabs")));
  const frame = child(pPr, "framePr");
  if (frame) {
    const dropCap = attr(frame, "dropCap");
    props.frame = {
      dropCap: dropCap === "drop" || dropCap === "margin" ? dropCap : undefined,
      lines: numAttr(frame, "lines"),
    };
  }
  assign("textDirection", val(pPr, "textDirection"));
  return props;
}

function parseCellMargins(element: Element | undefined): CellMargins | undefined {
  if (!element) return undefined;
  const margins: CellMargins = {};
  const read = (name: string) => {
    const node = child(element, name);
    if (!node) return undefined;
    const type = attr(node, "type");
    if (type === "nil") return 0;
    return measureToPt(attr(node, "w"));
  };
  const top = read("top");
  const bottom = read("bottom");
  const left = read("left") ?? read("start");
  const right = read("right") ?? read("end");
  if (top !== undefined) margins.topPt = top;
  if (bottom !== undefined) margins.bottomPt = bottom;
  if (left !== undefined) margins.leftPt = left;
  if (right !== undefined) margins.rightPt = right;
  return margins;
}

export function parseWidth(element: Element | undefined): Width | undefined {
  if (!element) return undefined;
  const type = attr(element, "type") ?? "dxa";
  const raw = attr(element, "w") ?? "0";
  if (type === "pct") {
    // Either fiftieths of a percent ("5000") or an explicit "100%".
    const value = raw.endsWith("%") ? Number(raw.slice(0, -1)) : Number(raw) / 50;
    return Number.isFinite(value) ? { type: "pct", value } : undefined;
  }
  if (type === "auto" || type === "nil") return { type, value: 0 };
  const points = measureToPt(raw);
  return points !== undefined ? { type: "dxa", value: points } : undefined;
}

function parseLook(element: Element | undefined): TableLook | undefined {
  if (!element) return undefined;
  const flag = (name: string) => {
    const value = attr(element, name);
    return value === "1" || value === "true" || value === "on";
  };
  const hex = attr(element, "val");
  if (hex && !attr(element, "firstRow")) {
    const bits = Number.parseInt(hex, 16);
    return {
      firstRow: Boolean(bits & 0x20),
      lastRow: Boolean(bits & 0x40),
      firstColumn: Boolean(bits & 0x80),
      lastColumn: Boolean(bits & 0x100),
      noHBand: Boolean(bits & 0x200),
      noVBand: Boolean(bits & 0x400),
    };
  }
  return {
    firstRow: flag("firstRow"),
    lastRow: flag("lastRow"),
    firstColumn: flag("firstColumn"),
    lastColumn: flag("lastColumn"),
    noHBand: flag("noHBand"),
    noVBand: flag("noVBand"),
  };
}

export function parseTableProps(tblPr: Element | undefined, theme: DocxTheme): TableProps {
  const props: TableProps = {};
  if (!tblPr) return props;
  const borders = parseBorders(child(tblPr, "tblBorders"), theme);
  if (borders) props.borders = borders;
  const margins = parseCellMargins(child(tblPr, "tblCellMar"));
  if (margins) props.cellMargins = margins;
  const width = parseWidth(child(tblPr, "tblW"));
  if (width) props.width = width;
  const jc = val(tblPr, "jc");
  if (jc) props.align = jc;
  const indent = parseWidth(child(tblPr, "tblInd"));
  if (indent?.type === "dxa") props.indentPt = indent.value;
  const layout = attr(child(tblPr, "tblLayout"), "type");
  if (layout === "fixed" || layout === "autofit") props.layout = layout;
  const shading = parseShading(child(tblPr, "shd"), theme);
  if (shading) props.shading = shading;
  const styleId = val(tblPr, "tblStyle");
  if (styleId) props.styleId = styleId;
  const look = parseLook(child(tblPr, "tblLook"));
  if (look) props.look = look;
  const spacing = parseWidth(child(tblPr, "tblCellSpacing"));
  if (spacing?.type === "dxa" && spacing.value > 0) props.cellSpacingPt = spacing.value;
  const bidi = onOff(tblPr, "bidiVisual");
  if (bidi !== undefined) props.bidiVisual = bidi;
  const rowBand = numAttr(child(tblPr, "tblStyleRowBandSize"), "val");
  if (rowBand !== undefined) props.rowBandSize = rowBand;
  const colBand = numAttr(child(tblPr, "tblStyleColBandSize"), "val");
  if (colBand !== undefined) props.colBandSize = colBand;
  return props;
}

export function parseCellProps(tcPr: Element | undefined, theme: DocxTheme): CellProps {
  const props: CellProps = {};
  if (!tcPr) return props;
  const borders = parseBorders(child(tcPr, "tcBorders"), theme);
  if (borders) props.borders = borders;
  const shading = parseShading(child(tcPr, "shd"), theme);
  if (shading) props.shading = shading;
  const margins = parseCellMargins(child(tcPr, "tcMar"));
  if (margins) props.margins = margins;
  const width = parseWidth(child(tcPr, "tcW"));
  if (width) props.width = width;
  const vAlign = val(tcPr, "vAlign");
  if (vAlign) props.vAlign = vAlign;
  const span = numAttr(child(tcPr, "gridSpan"), "val");
  if (span !== undefined && span > 1) props.gridSpan = span;
  const vMerge = child(tcPr, "vMerge");
  if (vMerge) props.vMerge = attr(vMerge, "val") === "restart" ? "restart" : "continue";
  const hMerge = child(tcPr, "hMerge");
  if (hMerge) props.hMerge = attr(hMerge, "val") === "restart" ? "restart" : "continue";
  const direction = val(tcPr, "textDirection");
  if (direction) props.textDirection = direction;
  const noWrap = onOff(tcPr, "noWrap");
  if (noWrap !== undefined) props.noWrap = noWrap;
  return props;
}

export function parseRowProps(trPr: Element | undefined): RowProps {
  const props: RowProps = {};
  if (!trPr) return props;
  const header = onOff(trPr, "tblHeader");
  if (header !== undefined) props.header = header;
  const cantSplit = onOff(trPr, "cantSplit");
  if (cantSplit !== undefined) props.cantSplit = cantSplit;
  const height = child(trPr, "trHeight");
  if (height) {
    const value = measureToPt(attr(height, "val"));
    if (value !== undefined) props.heightPt = value;
    props.heightRule = attr(height, "hRule") ?? "atLeast";
  }
  const before = numAttr(child(trPr, "gridBefore"), "val");
  if (before) props.gridBefore = before;
  const after = numAttr(child(trPr, "gridAfter"), "val");
  if (after) props.gridAfter = after;
  const hidden = onOff(trPr, "hidden");
  if (hidden !== undefined) props.hidden = hidden;
  return props;
}

export function parseStyleSheet(document: Document | null, theme: DocxTheme): StyleSheet {
  const sheet: StyleSheet = {
    styles: new Map(),
    docDefaultsRun: {},
    docDefaultsPara: {},
    byName: new Map(),
  };
  const root = document?.documentElement;
  if (!root) return sheet;
  const defaults = child(root, "docDefaults");
  sheet.docDefaultsRun = parseRunProps(child(child(defaults, "rPrDefault"), "rPr"), theme);
  sheet.docDefaultsPara = parseParaProps(child(child(defaults, "pPrDefault"), "pPr"), theme);

  for (const node of children(root, "style")) {
    const id = attr(node, "styleId");
    if (!id) continue;
    const typeRaw = attr(node, "type") ?? "paragraph";
    const type = (["paragraph", "character", "table", "numbering"].includes(typeRaw) ? typeRaw : "paragraph") as Style["type"];
    const isDefault = ["1", "true", "on"].includes(attr(node, "default") ?? "");
    const conditional = new Map<ConditionalType, ConditionalFormat>();
    for (const condition of children(node, "tblStylePr")) {
      const conditionType = attr(condition, "type") as ConditionalType | undefined;
      if (!conditionType) continue;
      conditional.set(conditionType, {
        pPr: parseParaProps(child(condition, "pPr"), theme),
        rPr: parseRunProps(child(condition, "rPr"), theme),
        tblPr: parseTableProps(child(condition, "tblPr"), theme),
        tcPr: parseCellProps(child(condition, "tcPr"), theme),
      });
    }
    const style: Style = {
      id,
      type,
      name: val(node, "name") ?? id,
      basedOn: val(node, "basedOn"),
      link: val(node, "link"),
      isDefault,
      pPr: parseParaProps(child(node, "pPr"), theme),
      rPr: parseRunProps(child(node, "rPr"), theme),
      tblPr: parseTableProps(child(node, "tblPr"), theme),
      trPr: parseRowProps(child(node, "trPr")),
      tcPr: parseCellProps(child(node, "tcPr"), theme),
      conditional,
    };
    sheet.styles.set(id, style);
    sheet.byName.set(style.name.toLowerCase(), id);
    if (isDefault) {
      if (type === "paragraph") sheet.defaultParagraphStyle = id;
      else if (type === "character") sheet.defaultCharacterStyle = id;
      else if (type === "table") sheet.defaultTableStyle = id;
    }
  }
  return sheet;
}

// ----- resolution -------------------------------------------------------------

/** Style chain from the root ancestor down to `styleId` (cycle-safe). */
export function styleChain(sheet: StyleSheet, styleId: string | undefined): Style[] {
  const chain: Style[] = [];
  const seen = new Set<string>();
  let current = styleId;
  while (current && !seen.has(current) && chain.length < 32) {
    seen.add(current);
    const style = sheet.styles.get(current);
    if (!style) break;
    chain.unshift(style);
    current = style.basedOn;
  }
  return chain;
}

const TOGGLE_RUN_KEYS = ["bold", "italic", "caps", "smallCaps", "strike", "doubleStrike", "hidden", "emboss", "imprint", "outline", "shadow"] as const;

function mergeBorders(base: Borders | undefined, over: Borders | undefined): Borders | undefined {
  if (!over) return base;
  if (!base) return { ...over };
  return { ...base, ...over };
}

export function mergeRun(base: RunProps, over: RunProps): RunProps {
  return { ...base, ...over };
}

export function mergePara(base: ParaProps, over: ParaProps): ParaProps {
  const merged: ParaProps = { ...base, ...over };
  merged.borders = mergeBorders(base.borders, over.borders);
  if (over.tabs || base.tabs) {
    // w:tab val="clear" removes an inherited stop at the same position.
    const tabs = new Map<number, TabStop>();
    for (const tab of base.tabs ?? []) tabs.set(Math.round(tab.positionPt * 20), tab);
    for (const tab of over.tabs ?? []) {
      const key = Math.round(tab.positionPt * 20);
      if (tab.kind === "clear") tabs.delete(key);
      else tabs.set(key, tab);
    }
    merged.tabs = [...tabs.values()].sort((a, b) => a.positionPt - b.positionPt);
  }
  return merged;
}

export function mergeTable(base: TableProps, over: TableProps): TableProps {
  const merged = { ...base, ...over };
  merged.borders = mergeBorders(base.borders, over.borders);
  merged.cellMargins = base.cellMargins || over.cellMargins ? { ...base.cellMargins, ...over.cellMargins } : undefined;
  return merged;
}

export function mergeCell(base: CellProps, over: CellProps): CellProps {
  const merged = { ...base, ...over };
  merged.borders = mergeBorders(base.borders, over.borders);
  merged.margins = base.margins || over.margins ? { ...base.margins, ...over.margins } : undefined;
  return merged;
}

/** Run properties contributed by a style chain (paragraph or character). */
export function chainRunProps(sheet: StyleSheet, styleId: string | undefined): RunProps {
  return styleChain(sheet, styleId).reduce<RunProps>((props, style) => mergeRun(props, style.rPr), {});
}

export function chainParaProps(sheet: StyleSheet, styleId: string | undefined): ParaProps {
  return styleChain(sheet, styleId).reduce<ParaProps>((props, style) => mergePara(props, style.pPr), {});
}

/**
 * Combines the run properties that come from the paragraph level (defaults,
 * table style, paragraph style) with those of a character style. Toggle
 * properties follow the spec: a character style that turns on something the
 * paragraph style already turned on turns it off again.
 */
export function combineToggles(paragraphLevel: RunProps, characterLevel: RunProps): RunProps {
  const combined = mergeRun(paragraphLevel, characterLevel);
  for (const key of TOGGLE_RUN_KEYS) {
    if (characterLevel[key] === true && paragraphLevel[key] === true) combined[key] = false;
  }
  return combined;
}

export function headingLevelForStyle(sheet: StyleSheet, styleId: string | undefined): number | undefined {
  for (const style of styleChain(sheet, styleId).reverse()) {
    const name = style.name.toLowerCase();
    const match = /^heading\s*(\d)$/.exec(name);
    if (match) return Number(match[1]);
    if (style.pPr.outlineLevel !== undefined && style.pPr.outlineLevel < 9) return style.pPr.outlineLevel + 1;
  }
  return undefined;
}

export function isTitleStyle(sheet: StyleSheet, styleId: string | undefined): boolean {
  return styleChain(sheet, styleId).some((style) => style.name.toLowerCase() === "title");
}

export function isSubtitleStyle(sheet: StyleSheet, styleId: string | undefined): boolean {
  return styleChain(sheet, styleId).some((style) => style.name.toLowerCase() === "subtitle");
}

/** True for TOC entry styles ("toc 1".."toc 9"). */
export function tocLevelForStyle(sheet: StyleSheet, styleId: string | undefined): number | undefined {
  for (const style of styleChain(sheet, styleId).reverse()) {
    const match = /^toc\s*(\d)$/.exec(style.name.toLowerCase());
    if (match) return Number(match[1]);
    if (style.name.toLowerCase() === "toc heading") return 0;
  }
  return undefined;
}

export { twipsToPt };
