import type { Border, Borders, ParaProps, RunProps } from "./styles";
import { round } from "./units";

/**
 * CSS for the converted document. Every element gets exact declarations
 * relative to its context (paragraph → body, run → paragraph), expressed in
 * em so reading apps can still scale the text. Identical declaration sets
 * share a generated class, which keeps chapters small.
 */

export class CssRegistry {
  private readonly classes = new Map<string, string>();
  private readonly extra: string[] = [];

  /** Returns a class for these declarations ("" when there are none). */
  classFor(declarations: string[]): string {
    const filtered = declarations.filter(Boolean);
    if (filtered.length === 0) return "";
    const key = filtered.join(";");
    let name = this.classes.get(key);
    if (!name) {
      name = `x${this.classes.size + 1}`;
      this.classes.set(key, name);
    }
    return name;
  }

  addRule(rule: string) {
    this.extra.push(rule);
  }

  rules(): string {
    const generated = [...this.classes].map(([declarations, name]) => `.${name}{${declarations}}`);
    return [...generated, ...this.extra].join("\n");
  }
}

// ----- fonts -------------------------------------------------------------------

export interface FontInfo {
  family?: string;
  pitch?: string;
  altName?: string;
}

const FONT_FALLBACKS: Array<[RegExp, string]> = [
  [/^calibri( light)?$/i, '"Carlito", "Segoe UI", "Helvetica Neue", Arial, sans-serif'],
  [/^aptos/i, '"Calibri", "Carlito", "Segoe UI", "Helvetica Neue", Arial, sans-serif'],
  [/^cambria/i, '"Caladea", Georgia, "Times New Roman", serif'],
  [/^times new roman$/i, '"Liberation Serif", "Tinos", "Nimbus Roman", Times, serif'],
  [/^arial$/i, '"Liberation Sans", "Arimo", "Helvetica Neue", Helvetica, sans-serif'],
  [/^arial narrow$/i, '"Liberation Sans Narrow", "Arial", sans-serif-condensed, sans-serif'],
  [/^helvetica/i, 'Arial, "Liberation Sans", sans-serif'],
  [/^courier new$/i, '"Liberation Mono", "Cousine", "Courier", monospace'],
  [/^consolas$/i, '"Inconsolata", "DejaVu Sans Mono", "Liberation Mono", monospace'],
  [/^georgia$/i, '"Gelasio", "Times New Roman", serif'],
  [/^garamond|^eb garamond/i, '"EB Garamond", Garamond, "Times New Roman", serif'],
  [/^book antiqua|^palatino/i, '"Palatino Linotype", Palatino, "TeX Gyre Pagella", "URW Palladio L", serif'],
  [/^century gothic/i, '"URW Gothic", "TeX Gyre Adventor", "Avant Garde", sans-serif'],
  [/^verdana$/i, '"DejaVu Sans", Verdana, sans-serif'],
  [/^tahoma$/i, '"DejaVu Sans", Tahoma, Verdana, sans-serif'],
  [/^trebuchet/i, '"Trebuchet MS", "Fira Sans", sans-serif'],
  [/^segoe ui/i, '"Segoe UI", "Noto Sans", "Helvetica Neue", Arial, sans-serif'],
  [/^bookman/i, '"Bookman Old Style", "TeX Gyre Bonum", "URW Bookman", serif'],
  [/^comic sans/i, '"Comic Sans MS", "Comic Neue", cursive'],
  [/^ms mincho|^mincho|^yu mincho|^simsun|^songti|^mingliu/i, '"Noto Serif CJK JP", "Noto Serif CJK SC", serif'],
  [/^ms gothic|^yu gothic|^meiryo|^simhei|^microsoft yahei|^malgun/i, '"Noto Sans CJK JP", "Noto Sans CJK SC", sans-serif'],
];

function quoteFont(name: string) {
  return /^[a-z-]+$/i.test(name) && !/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(name) ? name : `"${name.replace(/"/g, "")}"`;
}

export function fontStack(name: string | undefined, fonts: Map<string, FontInfo>): string | undefined {
  if (!name) return undefined;
  const info = fonts.get(name);
  for (const [pattern, fallback] of FONT_FALLBACKS) {
    if (pattern.test(name)) return `${quoteFont(name)}, ${fallback}`;
  }
  const generic = info?.pitch === "fixed" || info?.family === "modern"
    ? "monospace"
    : info?.family === "roman"
      ? "serif"
      : info?.family === "script"
        ? "cursive"
        : info?.family === "decorative"
          ? "fantasy"
          : /serif|times|roman|book|garamond|minion|baskerville|caslon|didot|bodoni/i.test(name) && !/sans/i.test(name)
            ? "serif"
            : "sans-serif";
  const alt = info?.altName ? `, ${quoteFont(info.altName)}` : "";
  return `${quoteFont(name)}${alt}, ${generic}`;
}

// ----- declarations ------------------------------------------------------------

const BORDER_STYLES: Record<string, string> = {
  single: "solid", thick: "solid", double: "double", triple: "double", dotted: "dotted", dashed: "dashed",
  dashSmallGap: "dashed", dotDash: "dashed", dotDotDash: "dotted", dashDotStroked: "dashed",
  thinThickSmallGap: "double", thickThinSmallGap: "double", thinThickThinSmallGap: "double",
  thinThickMediumGap: "double", thickThinMediumGap: "double", thinThickThinMediumGap: "double",
  thinThickLargeGap: "double", thickThinLargeGap: "double", thinThickThinLargeGap: "double",
  wave: "solid", doubleWave: "double", threeDEmboss: "ridge", threeDEngrave: "groove", outset: "outset", inset: "inset",
};

export function borderCss(border: Border | null | undefined): string | undefined {
  if (border === undefined) return undefined;
  if (border === null) return "none";
  const style = BORDER_STYLES[border.style] ?? "solid";
  // A double border needs at least 3px to show both lines.
  const width = style === "double" ? Math.max(border.widthPt * 3, 2.25) : border.widthPt;
  return `${round(width, 2)}pt ${style} ${border.color ?? "currentColor"}`;
}

const UNDERLINE_STYLES: Record<string, string> = {
  single: "solid", words: "solid", double: "double", thick: "solid", dotted: "dotted", dottedHeavy: "dotted",
  dash: "dashed", dashedHeavy: "dashed", dashLong: "dashed", dashLongHeavy: "dashed", dotDash: "dashed",
  dashDotHeavy: "dashed", dotDotDash: "dotted", dashDotDotHeavy: "dotted", wave: "wavy", wavyHeavy: "wavy", wavyDouble: "wavy",
};

export interface RunCss {
  declarations: string[];
  /** Semantic wrappers, outermost first. */
  tags: string[];
}

function em(valuePt: number, relativeToPt: number) {
  return `${round(valuePt / relativeToPt, 4)}em`;
}

function fontSizeOf(props: RunProps, fallback: number) {
  return props.sizePt ?? fallback;
}

/**
 * Declarations for a run, relative to the paragraph-level run properties
 * (`base`). Only differences are emitted; semantic tags carry b/i/u/s/sup/sub
 * so the meaning survives when a reader ignores CSS.
 */
export function runCss(run: RunProps, base: RunProps, fonts: Map<string, FontInfo>, baseSizePt: number): RunCss {
  const declarations: string[] = [];
  const tags: string[] = [];
  const baseSize = fontSizeOf(base, baseSizePt);
  const size = fontSizeOf(run, baseSize);

  if (Boolean(run.bold) !== Boolean(base.bold)) {
    if (run.bold) tags.push("strong");
    else declarations.push("font-weight:normal");
  }
  if (Boolean(run.italic) !== Boolean(base.italic)) {
    if (run.italic) tags.push("em");
    else declarations.push("font-style:normal");
  }
  const vertical = run.vertAlign === "baseline" ? undefined : run.vertAlign;
  const baseVertical = base.vertAlign === "baseline" ? undefined : base.vertAlign;
  if (vertical !== baseVertical) {
    if (vertical === "superscript") tags.push("sup");
    else if (vertical === "subscript") tags.push("sub");
  }
  const decorations: string[] = [];
  const underline = run.underline && run.underline !== "none" ? run.underline : undefined;
  const baseUnderline = base.underline && base.underline !== "none" ? base.underline : undefined;
  const strike = run.strike || run.doubleStrike;
  const baseStrike = base.strike || base.doubleStrike;
  if (underline !== baseUnderline || strike !== baseStrike || run.underlineColor !== base.underlineColor) {
    if (underline) decorations.push("underline");
    if (strike) decorations.push("line-through");
    if (decorations.length === 0) declarations.push("text-decoration:none");
    else if (underline === "single" && !strike && !run.underlineColor) tags.push("u");
    else if (strike && !underline && !run.doubleStrike) tags.push("s");
    else {
      const style = underline ? UNDERLINE_STYLES[underline] ?? "solid" : run.doubleStrike ? "double" : "solid";
      declarations.push(`text-decoration:${decorations.join(" ")} ${style}${run.underlineColor ? ` ${run.underlineColor}` : ""}`);
      if (underline && /heavy|thick/i.test(underline)) declarations.push("text-decoration-thickness:0.12em");
    }
  }
  if (Boolean(run.caps) !== Boolean(base.caps)) declarations.push(`text-transform:${run.caps ? "uppercase" : "none"}`);
  if (Boolean(run.smallCaps) !== Boolean(base.smallCaps)) declarations.push(`font-variant:${run.smallCaps ? "small-caps" : "normal"}`);
  if (run.color !== base.color) declarations.push(`color:${run.color && run.color !== "auto" ? run.color : "inherit"}`);
  const background = run.highlight && run.highlight !== "none" ? run.highlight : run.shading;
  const baseBackground = base.highlight && base.highlight !== "none" ? base.highlight : base.shading;
  if (background !== baseBackground) {
    if (background) declarations.push(`background-color:${background}`);
  }
  if (run.fontAscii !== base.fontAscii) {
    const stack = fontStack(run.fontAscii, fonts);
    if (stack) declarations.push(`font-family:${stack}`);
  }
  // Sub/superscript text is drawn smaller by the <sub>/<sup> UA style; only
  // write an explicit size when it differs from the paragraph's.
  if (Math.abs(size - baseSize) > 0.01) declarations.push(`font-size:${em(size, baseSize)}`);
  if (run.letterSpacingPt !== base.letterSpacingPt) {
    declarations.push(`letter-spacing:${run.letterSpacingPt ? em(run.letterSpacingPt, size) : "normal"}`);
  }
  if (run.positionPt && !vertical) declarations.push(`vertical-align:${em(run.positionPt, size)}`);
  if (run.scalePercent && run.scalePercent !== 100 && run.scalePercent !== base.scalePercent) {
    declarations.push(`font-stretch:${Math.max(50, Math.min(200, run.scalePercent))}%`);
  }
  if (run.emboss) declarations.push("text-shadow:-0.03em -0.03em 0 #fff,0.03em 0.03em 0 rgba(0,0,0,0.4)");
  else if (run.imprint) declarations.push("text-shadow:0.03em 0.03em 0 #fff,-0.03em -0.03em 0 rgba(0,0,0,0.4)");
  else if (run.shadow) declarations.push("text-shadow:0.05em 0.05em 0.03em rgba(0,0,0,0.45)");
  if (run.outline) declarations.push("-webkit-text-stroke:0.03em currentColor", "color:transparent");
  if (run.border && run.border !== base.border) {
    const css = borderCss(run.border);
    if (css && css !== "none") declarations.push(`border:${css}`, "padding:0 0.1em");
  }
  if (run.emphasisMark) {
    const mark = run.emphasisMark === "comma" ? "sesame" : run.emphasisMark === "circle" ? "open circle" : "dot";
    declarations.push(`text-emphasis:${mark}`, `-webkit-text-emphasis:${mark}`);
  }
  return { declarations, tags };
}

/** Paragraph-level run declarations relative to the document base. */
export function paragraphRunCss(run: RunProps, fonts: Map<string, FontInfo>, baseSizePt: number, baseFont: string | undefined, forceWeight: boolean): string[] {
  const declarations: string[] = [];
  const size = run.sizePt ?? baseSizePt;
  if (Math.abs(size - baseSizePt) > 0.01) declarations.push(`font-size:${em(size, baseSizePt)}`);
  if (run.fontAscii && run.fontAscii !== baseFont) {
    const stack = fontStack(run.fontAscii, fonts);
    if (stack) declarations.push(`font-family:${stack}`);
  }
  if (run.bold) declarations.push("font-weight:bold");
  else if (forceWeight) declarations.push("font-weight:normal");
  if (run.italic) declarations.push("font-style:italic");
  if (run.color && run.color !== "auto") declarations.push(`color:${run.color}`);
  if (run.caps) declarations.push("text-transform:uppercase");
  if (run.smallCaps) declarations.push("font-variant:small-caps");
  const underline = run.underline && run.underline !== "none";
  if (underline || run.strike || run.doubleStrike) {
    declarations.push(`text-decoration:${[underline ? "underline" : "", run.strike || run.doubleStrike ? "line-through" : ""].filter(Boolean).join(" ")}`);
  }
  if (run.letterSpacingPt) declarations.push(`letter-spacing:${em(run.letterSpacingPt, size)}`);
  const background = run.highlight && run.highlight !== "none" ? run.highlight : run.shading;
  if (background) declarations.push(`background-color:${background}`);
  return declarations;
}

const ALIGN: Record<string, string> = {
  left: "left", start: "start", right: "right", end: "end", center: "center",
  both: "justify", distribute: "justify", thaiDistribute: "justify", lowKashida: "justify", mediumKashida: "justify", highKashida: "justify",
};

export interface ParagraphBoxCss {
  declarations: string[];
  sizePt: number;
}

/**
 * Box declarations of a paragraph (alignment, indents, line height, keep
 * rules). Vertical margins are written separately once the neighbours are
 * known, because Word adds "space after" and "space before" together.
 */
/**
 * Word's "single" line spacing is the font's own line height (ascent + descent
 * + gap from its metrics) as a multiple of the font size.
 */
const SINGLE_LINE: Array<[RegExp, number]> = [
  [/^(times new roman|liberation serif|tinos|nimbus roman)/i, 1.15],
  [/^(arial|liberation sans|arimo|helvetica|nimbus sans)/i, 1.15],
  [/^(calibri|carlito)/i, 1.22],
  [/^(cambria|caladea)/i, 1.172],
  [/^georgia/i, 1.136],
  [/^verdana/i, 1.215],
  [/^tahoma/i, 1.207],
  [/^(garamond|eb garamond)/i, 1.12],
  [/^(book antiqua|palatino)/i, 1.17],
  [/^(courier new|liberation mono|cousine)/i, 1.133],
  [/^segoe ui/i, 1.33],
  [/^trebuchet/i, 1.16],
  [/^century gothic/i, 1.225],
  [/^(aptos)/i, 1.2],
  [/^(candara|constantia|corbel)/i, 1.22],
  [/^(consolas)/i, 1.17],
  [/^(franklin gothic)/i, 1.13],
  [/^(bookman)/i, 1.18],
];

export function singleLineFactor(font: string | undefined): number {
  if (font) for (const [pattern, factor] of SINGLE_LINE) if (pattern.test(font.trim())) return factor;
  return 1.17;
}

export function paragraphBoxCss(para: ParaProps, run: RunProps, baseSizePt: number, listIndent?: { hangingPt: number }): ParagraphBoxCss {
  const declarations: string[] = [];
  const size = run.sizePt ?? baseSizePt;
  const align = para.align ? ALIGN[para.align] : undefined;
  if (align && align !== "left" && align !== "start") {
    declarations.push(`text-align:${para.bidi && (align === "right" || align === "end") ? "left" : align}`);
  }
  if (para.align === "distribute") declarations.push("text-align-last:justify");
  const left = para.indentLeftPt ?? 0;
  const right = para.indentRightPt ?? 0;
  const hanging = para.hangingPt ?? 0;
  const firstLine = para.firstLinePt ?? 0;
  const startSide = para.bidi ? "right" : "left";
  const endSide = para.bidi ? "left" : "right";
  if (left) declarations.push(`margin-${startSide}:${em(left, size)}`);
  if (right) declarations.push(`margin-${endSide}:${em(right, size)}`);
  const indent = hanging ? -hanging : firstLine;
  if (indent || listIndent) declarations.push(`text-indent:${em(indent, size)}`);
  if (para.lineValue !== undefined) {
    if (para.lineRule === "exact") declarations.push(`line-height:${em(twips(para.lineValue), size)}`);
    else if (para.lineRule === "atLeast") {
      const minimum = twips(para.lineValue);
      const single = singleLineFactor(run.fontAscii);
      declarations.push(`line-height:${minimum > size * single ? em(minimum, size) : round(single, 3)}`);
    } else {
      // "auto" is in 240ths of the font's own single line height.
      declarations.push(`line-height:${round((para.lineValue / 240) * singleLineFactor(run.fontAscii), 3)}`);
    }
  }
  if (para.keepNext) declarations.push("break-after:avoid", "page-break-after:avoid");
  if (para.keepLines) declarations.push("break-inside:avoid", "page-break-inside:avoid");
  if (para.pageBreakBefore) declarations.push("break-before:page", "page-break-before:always");
  if (para.widowControl === false) declarations.push("orphans:1", "widows:1");
  if (para.suppressAutoHyphens) declarations.push("hyphens:manual");
  if (para.bidi) declarations.push("direction:rtl");
  return { declarations, sizePt: size };
}

function twips(value: number) {
  return value / 20;
}

export function boxBordersCss(borders: Borders | undefined, shading: string | undefined, sizePt: number): string[] {
  const declarations: string[] = [];
  if (borders) {
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const border = borders[side];
      const css = borderCss(border);
      if (!css || css === "none") continue;
      declarations.push(`border-${side}:${css}`);
      if (border?.spacePt) declarations.push(`padding-${side}:${em(border.spacePt, sizePt)}`);
    }
  }
  if (shading) declarations.push(`background-color:${shading}`);
  return declarations;
}

export function marginDeclarations(topPt: number, bottomPt: number, sizePt: number): string[] {
  const declarations: string[] = [];
  if (topPt > 0.01) declarations.push(`margin-top:${em(topPt, sizePt)}`);
  if (bottomPt > 0.01) declarations.push(`margin-bottom:${em(bottomPt, sizePt)}`);
  return declarations;
}

export function emOf(valuePt: number, relativeToPt: number) {
  return em(valuePt, relativeToPt);
}
