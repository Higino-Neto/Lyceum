import { clamp, textSimilarity } from "./math";
import type { DocumentStats, Line, PageModel } from "./types";

interface NoiseSignature {
  text: string;
  yBucket: number;
  xBucket: number;
  pageNumbers: Set<number>;
  examples: Line[];
}

export interface NoiseModel {
  repeated: NoiseSignature[];
  totalPages: number;
}

function normalizeNoiseText(text: string) {
  return text
    .toLowerCase()
    .replace(/\d+/g, "")
    .replace(/[^\p{L}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isPageNumber(text: string) {
  return /^\s*(\d{1,4}|[ivxlcdm]{1,8})\s*$/i.test(text);
}

export function buildNoiseModel(pages: PageModel[], stats: DocumentStats): NoiseModel {
  const signatures: NoiseSignature[] = [];

  for (const page of pages) {
    for (const line of page.lines) {
      const nearEdge =
        line.bbox.y0 < page.height * 0.14 || line.bbox.y1 > page.height * 0.86;

      if (!nearEdge) continue;

      const text = normalizeNoiseText(line.text);
      if (!text && !isPageNumber(line.text)) continue;

      const yBucket = Math.round(line.bbox.y0 / Math.max(1, stats.bodyFontSize * 2));
      const xBucket = Math.round(line.left / Math.max(1, stats.bodyFontSize * 4));
      let signature = signatures.find(
        (candidate) =>
          candidate.yBucket === yBucket &&
          Math.abs(candidate.xBucket - xBucket) <= 1 &&
          textSimilarity(candidate.text, text) >= 0.82,
      );

      if (!signature) {
        signature = {
          text,
          yBucket,
          xBucket,
          pageNumbers: new Set(),
          examples: [],
        };
        signatures.push(signature);
      }

      signature.pageNumbers.add(page.pageNumber);
      signature.examples.push(line);
    }
  }

  return {
    repeated: signatures,
    totalPages: pages.length,
  };
}

export function scoreNoise(line: Line, page: PageModel, model: NoiseModel, stats: DocumentStats) {
  const topDistance = line.bbox.y0 / page.height;
  const bottomDistance = 1 - line.bbox.y1 / page.height;
  const positionScore = clamp((0.16 - Math.min(topDistance, bottomDistance)) / 0.16);
  const shortTextScore = clamp((28 - line.text.length) / 28);
  const fontScore = clamp((stats.bodyFontSize * 1.1 - line.avgFontSize) / stats.bodyFontSize);
  const pageNumberPatternScore = isPageNumber(line.text) ? 1 : 0;
  const normalized = normalizeNoiseText(line.text);
  const matchingSignature = model.repeated.find((signature) => {
    const frequency = signature.pageNumbers.size / Math.max(1, model.totalPages);
    return frequency >= 0.35 && textSimilarity(signature.text, normalized) >= 0.82;
  });
  const repetitionScore = matchingSignature
    ? clamp(matchingSignature.pageNumbers.size / Math.max(1, model.totalPages * 0.5))
    : 0;

  const score =
    0.3 * positionScore +
    0.25 * repetitionScore +
    0.15 * shortTextScore +
    0.15 * fontScore +
    0.15 * pageNumberPatternScore;
  const repeatedEdgeLine = repetitionScore >= 0.9 && positionScore >= 0.75;

  const titleLike =
    line.avgFontSize > (stats.fontSizeAnalysis?.headingThresholds.h3Min ?? stats.bodyFontSize * 1.18) &&
    line.bbox.y0 < page.height * 0.35 &&
    line.text.length > 3;

  if (titleLike) return Math.min(score, 0.45);
  if (repeatedEdgeLine) return Math.max(score, 0.82);

  return score;
}

/**
 * The line set apart at the top and at the bottom edge of a page: inside
 * the outer 13% and separated from the rest of the text by more than a
 * body line.
 */
function edgeLines(page: PageModel, stats: DocumentStats) {
  const sorted = [...page.lines].sort((a, b) => a.bbox.y0 - b.bbox.y0);
  const separation = Math.max(stats.bodyFontSize * 1.1, stats.medianLineGap * 2.5);
  const result: Array<{ line: Line; band: "top" | "bottom" }> = [];
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first && first.bbox.y1 <= page.height * 0.13 && (!sorted[1] || sorted[1].bbox.y0 - first.bbox.y1 >= separation)) {
    result.push({ line: first, band: "top" });
  }
  if (last && last !== first && last.bbox.y0 >= page.height * 0.87) {
    const previous = sorted[sorted.length - 2];
    if (!previous || last.bbox.y0 - previous.bbox.y1 >= separation) result.push({ line: last, band: "bottom" });
  }
  return result;
}

/**
 * Running headers, footers and page numbers. A slot (band and vertical
 * position) that holds a set-apart line on many pages is a running slot;
 * text that recurs in it is page furniture even when it changes from
 * chapter to chapter (the chapter title in a two-sided book). Text repeated
 * at an edge on many pages, and bare page numbers at an edge, go as well.
 */
export function findRunningLines(pages: PageModel[], stats: DocumentStats) {
  const slotKey = (band: string, line: Line) => `${band}:${Math.round(line.bbox.y0 / 4)}`;
  const candidates: Array<{ line: Line; band: string; slot: string; text: string; page: number }> = [];
  const slotPages = new Map<string, Set<number>>();
  const textPages = new Map<string, Set<number>>();
  for (const page of pages) {
    for (const { line, band } of edgeLines(page, stats)) {
      const slot = slotKey(band, line);
      const text = normalizeNoiseText(line.text);
      candidates.push({ line, band, slot, text, page: page.pageNumber });
      // Neighbouring buckets count together (a baseline can sit on a boundary).
      for (const key of [slot, `${band}:${Math.round(line.bbox.y0 / 4) + 1}`, `${band}:${Math.round(line.bbox.y0 / 4) - 1}`]) {
        if (!slotPages.has(key)) slotPages.set(key, new Set());
        slotPages.get(key)!.add(page.pageNumber);
      }
      const textKey = `${band}:${text}`;
      if (text) {
        if (!textPages.has(textKey)) textPages.set(textKey, new Set());
        textPages.get(textKey)!.add(page.pageNumber);
      }
    }
  }
  const running = new Set<Line>();
  const slotThreshold = Math.max(3, pages.length * 0.25);
  const textThreshold = Math.max(3, pages.length * 0.05);
  for (const candidate of candidates) {
    const { line } = candidate;
    const short = line.text.length <= 80 && line.avgFontSize <= stats.bodyFontSize * 1.15;
    if (!short) continue;
    // A slot alone does not condemn a line: on pages without a header the
    // first body line sits in the same place. In a running slot, text seen
    // on two pages (a chapter title over its pages) is a header.
    const textCount = candidate.text.length > 0 ? textPages.get(`${candidate.band}:${candidate.text}`)?.size ?? 0 : 0;
    const inRunningSlot = textCount >= 2 && (slotPages.get(candidate.slot)?.size ?? 0) >= slotThreshold;
    const repeatedText = textCount >= textThreshold;
    if (inRunningSlot || repeatedText || (isPageNumber(line.text) && pages.length > 1)) running.add(line);
  }
  return running;
}

export function removeNoiseLines(pages: PageModel[], stats: DocumentStats) {
  const model = buildNoiseModel(pages, stats);
  const running = pages.length >= 3 ? findRunningLines(pages, stats) : new Set<Line>();

  return pages.map<PageModel>((page) => ({
    ...page,
    lines: page.lines.filter((line) => !running.has(line) && scoreNoise(line, page, model, stats) < 0.72),
  }));
}
