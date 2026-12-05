import { attr, child, children, firstDescendant } from "./xml";

export interface DocxTheme {
  majorLatin?: string;
  minorLatin?: string;
  majorEastAsia?: string;
  minorEastAsia?: string;
  majorComplex?: string;
  minorComplex?: string;
  colors: Map<string, string>;
}

const COLOR_ALIASES: Record<string, string> = {
  text1: "dk1",
  background1: "lt1",
  text2: "dk2",
  background2: "lt2",
  dark1: "dk1",
  light1: "lt1",
  dark2: "dk2",
  light2: "lt2",
  hyperlink: "hlink",
  followedHyperlink: "folHlink",
};

export function emptyTheme(): DocxTheme {
  return { colors: new Map() };
}

function colorOf(element: Element | undefined): string | undefined {
  if (!element) return undefined;
  const srgb = child(element, "srgbClr");
  if (srgb) return attr(srgb, "val");
  const sys = child(element, "sysClr");
  if (sys) return attr(sys, "lastClr") ?? (attr(sys, "val") === "window" ? "FFFFFF" : "000000");
  return undefined;
}

export function readTheme(document: Document | null): DocxTheme {
  const theme = emptyTheme();
  if (!document) return theme;
  const scheme = firstDescendant(document, "clrScheme");
  for (const node of children(scheme)) {
    const color = colorOf(node);
    if (color) theme.colors.set(node.localName, color.toUpperCase());
  }
  const fontScheme = firstDescendant(document, "fontScheme");
  const major = child(fontScheme, "majorFont");
  const minor = child(fontScheme, "minorFont");
  const typeface = (element: Element | undefined, name: string) => attr(child(element, name), "typeface") || undefined;
  theme.majorLatin = typeface(major, "latin");
  theme.minorLatin = typeface(minor, "latin");
  theme.majorEastAsia = typeface(major, "ea");
  theme.minorEastAsia = typeface(minor, "ea");
  theme.majorComplex = typeface(major, "cs");
  theme.minorComplex = typeface(minor, "cs");
  return theme;
}

/** Resolves `w:asciiTheme="minorHAnsi"` style references to a typeface. */
export function themeFont(theme: DocxTheme, reference: string | undefined): string | undefined {
  if (!reference) return undefined;
  const major = reference.startsWith("major");
  if (/EastAsia$/.test(reference)) return major ? theme.majorEastAsia : theme.minorEastAsia;
  if (/Bidi$/.test(reference)) return major ? theme.majorComplex : theme.minorComplex;
  return major ? theme.majorLatin : theme.minorLatin;
}

function clampByte(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex([r, g, b]: [number, number, number]) {
  return [r, g, b].map((channel) => clampByte(channel).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * Applies Word's themeTint/themeShade (hex 00-FF) to a base color, the way
 * Word computes them (in RGB, close enough to the HSL variant visually).
 */
export function applyTintShade(hex: string, tint?: string, shade?: string): string {
  let rgb = hexToRgb(hex);
  if (!rgb) return hex;
  if (shade) {
    const factor = Number.parseInt(shade, 16) / 255;
    if (Number.isFinite(factor)) rgb = rgb.map((channel) => channel * factor) as [number, number, number];
  }
  if (tint) {
    const factor = Number.parseInt(tint, 16) / 255;
    if (Number.isFinite(factor)) rgb = rgb.map((channel) => channel * factor + 255 * (1 - factor)) as [number, number, number];
  }
  return rgbToHex(rgb);
}

/**
 * The color of a `w:color`/`w:shd` style element: explicit hex, or a theme
 * color with tint/shade. "auto" yields undefined (inherit the reader's).
 */
export function resolveColor(
  theme: DocxTheme,
  value: string | undefined,
  themeColor?: string,
  tint?: string,
  shade?: string,
): string | undefined {
  if (themeColor) {
    const base = theme.colors.get(COLOR_ALIASES[themeColor] ?? themeColor);
    if (base) return `#${applyTintShade(base, tint, shade)}`;
  }
  if (!value || value === "auto") return undefined;
  if (/^[0-9a-f]{6}$/i.test(value)) return `#${value.toUpperCase()}`;
  return undefined;
}

const DRAWING_SCHEME_ALIASES: Record<string, string> = { tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" };

function schemeKey(name: string | undefined) {
  if (!name) return "";
  return DRAWING_SCHEME_ALIASES[name] ?? COLOR_ALIASES[name] ?? name;
}

/** DrawingML color element (`a:srgbClr`, `a:schemeClr` with lumMod/lumOff...). */
export function resolveDrawingColor(theme: DocxTheme, container: Element | undefined): string | undefined {
  if (!container) return undefined;
  const srgb = child(container, "srgbClr");
  const scheme = child(container, "schemeClr");
  const sys = child(container, "sysClr");
  const node = srgb ?? scheme ?? sys;
  if (!node) return undefined;
  let hex = srgb
    ? attr(srgb, "val")
    : sys
      ? attr(sys, "lastClr") ?? "000000"
      : theme.colors.get(schemeKey(attr(scheme, "val")));
  if (!hex) return undefined;
  let rgb = hexToRgb(hex);
  if (!rgb) return undefined;
  for (const modifier of children(node)) {
    const amount = Number(attr(modifier, "val")) / 100000;
    if (!Number.isFinite(amount)) continue;
    if (modifier.localName === "lumMod") rgb = rgb.map((channel) => channel * amount) as [number, number, number];
    else if (modifier.localName === "lumOff") rgb = rgb.map((channel) => channel + 255 * amount) as [number, number, number];
    else if (modifier.localName === "tint") rgb = rgb.map((channel) => channel * amount + 255 * (1 - amount)) as [number, number, number];
    else if (modifier.localName === "shade") rgb = rgb.map((channel) => channel * amount) as [number, number, number];
  }
  hex = rgbToHex(rgb);
  return `#${hex}`;
}

/** Word's named highlight colors (w:highlight). */
export const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: "#FFFF00",
  green: "#00FF00",
  cyan: "#00FFFF",
  magenta: "#FF00FF",
  blue: "#0000FF",
  red: "#FF0000",
  darkBlue: "#00008B",
  darkCyan: "#008B8B",
  darkGreen: "#006400",
  darkMagenta: "#800080",
  darkRed: "#8B0000",
  darkYellow: "#808000",
  darkGray: "#A9A9A9",
  lightGray: "#D3D3D3",
  black: "#000000",
  white: "#FFFFFF",
};
