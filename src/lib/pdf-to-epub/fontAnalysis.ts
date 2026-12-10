import type { Token } from "./types";
import { minOf } from "../lyceum/arrays";

export interface FontGroupStats {
  fontName: string;
  baseName: string;
  avgNormalizedWidth: number;
  avgSkewFactor: number;
  avgHeightRatio: number;
  tokenCount: number;
  boldCandidate: boolean;
  italicCandidate: boolean;
  widthConfidence: number;
  skewConfidence: number;
}

export interface FontProfile {
  groups: Map<string, FontGroupStats>;
  families: Map<string, FontGroupStats[]>;
}

export interface StyleClassification {
  bold: boolean;
  italic: boolean;
  boldConfidence: number;
  italicConfidence: number;
}

function extractFontBaseName(fontName: string): string {
  const plusIndex = fontName.indexOf("+");
  const base = plusIndex >= 0 ? fontName.slice(plusIndex + 1) : fontName;
  return base
    .replace(/(bold|black|heavy|semibold|demi|extra)/gi, "")
    .replace(/(italic|oblique|slanted|kursiv)/gi, "")
    .replace(/[-_,]/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Bold and italic from a PostScript font name: "Times-BoldItalic",
 * "TimesNewRomanPS-ItalicMT", "Minion-It", "Garamond,Bold", URW's
 * "NimbusRomNo9L-Medi" (the bold of that family), and TeX's
 * Computer Modern names (CMBX10 bold, CMTI10 / CMSL10 italic).
 */
export function fontStyleFromName(fontName: string) {
  const base = fontName.slice(fontName.indexOf("+") + 1);
  const name = base.toLowerCase();
  const style = name.split(/[-,]/).slice(1).join("-");
  return {
    bold: /bold|black|heavy|semibold|demibold|ultra/.test(name) || /^(?:bd|b|bi|bdit|sb|medi|mediital?|demi|demiital?)(?:$|[^a-z])/.test(style) || /^(?:cm|lm)(?:bx|b)\d/.test(name),
    italic: /italic|oblique|slanted|kursiv|inclined/.test(name) || /(?:^|bold|semibold|bd|b|demi|medi|regu)(?:it|i|ital)(?:$|[^a-z])/.test(style) || /^(?:cm|lm)(?:ti|sl|bxti|bxsl|mi)\d/.test(name),
  };
}

function inferStyleFromName(fontName: string) {
  return fontStyleFromName(fontName);
}

export function buildFontProfile(tokens: Token[]): FontProfile {
  const groupAccum = new Map<string, {
    totalWidth: number;
    totalChars: number;
    totalSkew: number;
    totalHeightRatio: number;
    count: number;
    rawName: string;
  }>();

  for (const token of tokens) {
    if (token.text.length === 0 || token.fontSize <= 0) continue;

    const baseName = extractFontBaseName(token.fontName);
    const entry = groupAccum.get(baseName);
    const charCount = Math.max(1, token.text.replace(/\s/g, "").length);
    const normalizedWidth = token.width / (charCount * token.fontSize);
    const skewFactor = token.rawTransform ? Math.abs(token.rawTransform[1] || 0) : 0;
    const heightRatio = token.height / token.fontSize;

    if (entry) {
      entry.totalWidth += normalizedWidth * charCount;
      entry.totalChars += charCount;
      entry.totalSkew += skewFactor * charCount;
      entry.totalHeightRatio += heightRatio * charCount;
      entry.count += charCount;
    } else {
      groupAccum.set(baseName, {
        totalWidth: normalizedWidth * charCount,
        totalChars: charCount,
        totalSkew: skewFactor * charCount,
        totalHeightRatio: heightRatio * charCount,
        count: charCount,
        rawName: token.fontName,
      });
    }
  }

  const groups = new Map<string, FontGroupStats>();
  const families = new Map<string, FontGroupStats[]>();

  const allStats: FontGroupStats[] = [];

  for (const [baseName, acc] of groupAccum) {
    const stats: FontGroupStats = {
      fontName: acc.rawName,
      baseName,
      avgNormalizedWidth: acc.totalWidth / acc.totalChars,
      avgSkewFactor: acc.totalSkew / acc.totalChars,
      avgHeightRatio: acc.totalHeightRatio / acc.totalChars,
      tokenCount: acc.count,
      boldCandidate: false,
      italicCandidate: false,
      widthConfidence: 0,
      skewConfidence: 0,
    };
    groups.set(baseName, stats);
    allStats.push(stats);

    const familyKey = baseName.replace(/psmt$|mt$|regular$/i, "");
    const family = families.get(familyKey) || [];
    family.push(stats);
    families.set(familyKey, family);
  }

  const baselineWidth = allStats.length
    ? minOf(allStats.map((s) => s.avgNormalizedWidth))
    : 0;

  for (const stats of allStats) {
    const nameStyle = inferStyleFromName(stats.fontName);

    if (baselineWidth > 0) {
      const widthRatio = stats.avgNormalizedWidth / baselineWidth;
      const excessWidth = widthRatio - 1;

      if (excessWidth > 0.08) {
        stats.boldCandidate = true;
        stats.widthConfidence = Math.min(1, excessWidth / 0.3);
      }
    }

    if (stats.avgSkewFactor > 0.03) {
      stats.italicCandidate = true;
      stats.skewConfidence = Math.min(1, (stats.avgSkewFactor - 0.03) / 0.15);
    }

    if (nameStyle.bold && !stats.boldCandidate) {
      stats.boldCandidate = true;
      stats.widthConfidence = Math.max(stats.widthConfidence, 0.7);
    }

    if (nameStyle.italic && !stats.italicCandidate) {
      stats.italicCandidate = true;
      stats.skewConfidence = Math.max(stats.skewConfidence, 0.7);
    }

    for (const other of allStats) {
      if (other === stats) continue;
      const sameFamily = other.baseName === stats.baseName.replace(/bold|italic/gi, "");
      if (sameFamily && other.avgNormalizedWidth < stats.avgNormalizedWidth) {
        stats.boldCandidate = true;
        const diff = (stats.avgNormalizedWidth - other.avgNormalizedWidth) / other.avgNormalizedWidth;
        stats.widthConfidence = Math.min(1, diff / 0.2);
      }
    }
  }

  return { groups, families };
}

/** pdf.js placeholder ids (g_d0_f1) carry no style; real PostScript names do. */
function isRealFontName(fontName: string) {
  return Boolean(fontName) && fontName !== "unknown" && !/^g_d\d+_f\d+$/.test(fontName);
}

export function classifyTokenStyle(token: Token, profile: FontProfile): StyleClassification {
  if (isRealFontName(token.fontName)) {
    // A real font name is authoritative; a skewed text matrix still marks a
    // synthetic oblique.
    const nameStyle = fontStyleFromName(token.fontName);
    const skewed = Boolean(token.rawTransform && Math.abs(token.rawTransform[2] || 0) > 0.15 * Math.abs(token.rawTransform[3] || 1) && Math.abs(token.rawTransform[1] || 0) < 0.01);
    return {
      bold: nameStyle.bold,
      italic: nameStyle.italic || skewed,
      boldConfidence: nameStyle.bold ? 0.9 : 0,
      italicConfidence: nameStyle.italic || skewed ? 0.9 : 0,
    };
  }
  const baseName = extractFontBaseName(token.fontName);
  const group = profile.groups.get(baseName);

  if (!group) {
    const nameStyle = inferStyleFromName(token.fontName);
    return {
      bold: nameStyle.bold,
      italic: nameStyle.italic,
      boldConfidence: nameStyle.bold ? 0.7 : 0,
      italicConfidence: nameStyle.italic ? 0.7 : 0,
    };
  }

  const boldConfidence = group.boldCandidate ? Math.max(0.5, group.widthConfidence) : 0;
  let italicConfidence = group.italicCandidate ? Math.max(0.5, group.skewConfidence) : 0;

  if (token.rawTransform) {
    const explicitSkew = Math.abs(token.rawTransform[1] || 0);
    if (explicitSkew > 0.05 && italicConfidence < 0.3) {
      italicConfidence = Math.min(1, explicitSkew / 0.3);
    }
  }

  return {
    bold: boldConfidence >= 0.45,
    italic: italicConfidence >= 0.45,
    boldConfidence,
    italicConfidence,
  };
}
