/** OOXML measurement units. */

/** Twentieths of a point (dxa), used for indents, spacing, page size. */
export const twipsToPt = (twips: number) => twips / 20;
/** English Metric Units, used by DrawingML (914400 per inch). */
export const emuToPt = (emu: number) => emu / 12700;
export const emuToPx = (emu: number) => emu / 9525;
/** Half-points, used by font sizes (w:sz). */
export const halfPointsToPt = (halfPoints: number) => halfPoints / 2;
/** Eighths of a point, used by border widths (w:sz on borders). */
export const eighthsToPt = (eighths: number) => eighths / 8;
export const ptToMm = (pt: number) => (pt * 25.4) / 72;

/** Rounds to at most `digits` decimals and drops trailing zeros. */
export function round(value: number, digits = 3): string {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Parses an OOXML "universal measure" (e.g. "12pt", "1.5in", "2cm") or a bare
 * number in the given default unit, returning points.
 */
export function measureToPt(raw: string | undefined, bareUnit: "twips" | "emu" | "pt" = "twips"): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const match = /^(-?\d+(?:\.\d+)?)(mm|cm|in|pt|pc|pi)?$/.exec(raw.trim());
  if (!match) return undefined;
  const value = Number(match[1]);
  switch (match[2]) {
    case "mm": return (value * 72) / 25.4;
    case "cm": return (value * 72) / 2.54;
    case "in": return value * 72;
    case "pt": return value;
    case "pc":
    case "pi": return value * 12;
    default:
      if (bareUnit === "emu") return emuToPt(value);
      if (bareUnit === "pt") return value;
      return twipsToPt(value);
  }
}

/** VML style lengths ("width:120pt;height:3in"). Returns points. */
export function cssLengthToPt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = /^(-?\d+(?:\.\d+)?)(px|pt|in|cm|mm|pc|em)?$/.exec(raw.trim());
  if (!match) return undefined;
  const value = Number(match[1]);
  switch (match[2]) {
    case "px": return value * 0.75;
    case "in": return value * 72;
    case "cm": return (value * 72) / 2.54;
    case "mm": return (value * 72) / 25.4;
    case "pc": return value * 12;
    case "em": return value * 12;
    default: return value;
  }
}
