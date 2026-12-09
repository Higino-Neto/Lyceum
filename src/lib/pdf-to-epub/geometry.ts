import { combineBBoxes, median, percentile, weightedAverage } from "./math";
import type { BBox, DocumentStats, FontSizeAnalysis, FontSizeCluster, ImageCandidate, Line, PageModel, Token } from "./types";
import { minOf, maxOf } from "../lyceum/arrays";
import { fontStyleFromName } from "./fontAnalysis";

export interface PdfJsTextItemLike {
  str: string;
  width?: number;
  height?: number;
  fontName?: string;
  transform: number[];
  dir?: "ltr" | "rtl";
}

export interface PdfJsPageLike {
  pageNumber?: number;
  getViewport(args: { scale: number }): { width: number; height: number };
  getTextContent(args?: {
    includeMarkedContent?: boolean;
    disableCombineTextItems?: boolean;
  }): Promise<{ items: unknown[] }>;
  getOperatorList?(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  commonObjs?: { has(id: string): boolean; get(id: string): unknown };
}

export function tokenBBox(token: Token): BBox {
  return {
    x0: token.x,
    y0: token.y,
    x1: token.x + token.width,
    y1: token.y + token.height,
    width: token.width,
    height: token.height,
  };
}

function isTextItem(item: unknown): item is PdfJsTextItemLike {
  return Boolean(
    item &&
      typeof item === "object" &&
      "str" in item &&
      "transform" in item &&
      Array.isArray((item as PdfJsTextItemLike).transform),
  );
}

function inferFontFlags(fontName: string) {
  return fontStyleFromName(fontName);
}

/**
 * pdf.js names fonts by internal ids (g_d0_f1); once the page's operator
 * list has been read, the real PostScript name is in commonObjs. Tokens get
 * that name, and bold/italic from it, so style analysis sees real fonts.
 */
export function resolveTokenFontNames(page: PdfJsPageLike, tokens: Token[]) {
  const objects = page.commonObjs;
  if (!objects) return;
  const names = new Map<string, string | null>();
  for (const token of tokens) {
    let name = names.get(token.fontName);
    if (name === undefined) {
      name = null;
      try {
        if (objects.has(token.fontName)) {
          const font = objects.get(token.fontName) as { name?: string } | null;
          if (font?.name) name = font.name;
        }
      } catch {
        name = null;
      }
      names.set(token.fontName, name);
    }
    if (!name) continue;
    token.fontName = name;
    const flags = fontStyleFromName(name);
    token.bold = flags.bold;
    token.italic = flags.italic;
  }
}

export async function extractTokensFromPdfJsPage(
  page: PdfJsPageLike,
  pageNumber: number,
): Promise<{ width: number; height: number; tokens: Token[] }> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent({
    includeMarkedContent: true,
    disableCombineTextItems: false,
  });

  const tokens = content.items
    .filter(isTextItem)
    .filter((item) => item.str.trim().length > 0)
    .map<Token>((item, sourceIndex) => {
      const [a, b, , d, e, f] = item.transform;
      const fontSize = Math.max(1, Math.hypot(a, b) || Math.abs(d) || item.height || 1);
      const width = Math.max(0, item.width ?? item.str.length * fontSize * 0.5);
      const height = Math.max(1, item.height ?? fontSize);
      const fontName = item.fontName || "unknown";
      const flags = inferFontFlags(fontName);

      return {
        text: item.str,
        x: e,
        y: viewport.height - f - height,
        width,
        height,
        fontName,
        fontSize,
        pageNumber,
        rawTransform: item.transform,
        dir: item.dir,
        sourceIndex,
        ...flags,
      };
    });

  return {
    width: viewport.width,
    height: viewport.height,
    tokens,
  };
}

function verticalOverlapRatio(a: BBox, b: BBox) {
  const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (overlap <= 0) return 0;
  return overlap / Math.max(1, Math.min(a.height, b.height));
}

function matrixMultiply(left: number[], right: number[]) {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function transformPoint(matrix: number[], x: number, y: number) {
  return {
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  };
}

function imageBBoxFromMatrix(matrix: number[], pageWidth: number, pageHeight: number): BBox | null {
  const points = [
    transformPoint(matrix, 0, 0),
    transformPoint(matrix, 1, 0),
    transformPoint(matrix, 0, 1),
    transformPoint(matrix, 1, 1),
  ];
  const x0 = Math.max(0, minOf(points.map((point) => point.x)));
  const x1 = Math.min(pageWidth, maxOf(points.map((point) => point.x)));
  const pdfY0 = Math.max(0, minOf(points.map((point) => point.y)));
  const pdfY1 = Math.min(pageHeight, maxOf(points.map((point) => point.y)));
  const y0 = Math.max(0, pageHeight - pdfY1);
  const y1 = Math.min(pageHeight, pageHeight - pdfY0);
  const width = x1 - x0;
  const height = y1 - y0;

  if (width < 24 || height < 24) return null;

  return { x0, y0, x1, y1, width, height };
}

export async function extractImageCandidatesFromPdfJsPage(
  page: PdfJsPageLike,
  args: {
    pageNumber: number;
    width: number;
    height: number;
    ops?: Record<string, number>;
  },
): Promise<ImageCandidate[]> {
  if (!page.getOperatorList || !args.ops) return [];

  const operatorList = await page.getOperatorList();
  const transformOp = args.ops.transform;
  const saveOp = args.ops.save;
  const restoreOp = args.ops.restore;
  const imageOps = new Set(
    [
      args.ops.paintImageXObject,
      args.ops.paintJpegXObject,
      args.ops.paintInlineImageXObject,
      args.ops.paintImageMaskXObject,
      args.ops.paintImageMaskXObjectGroup,
      args.ops.paintImageXObjectRepeat,
      args.ops.paintInlineImageXObjectGroup,
    ].filter((value): value is number => typeof value === "number"),
  );
  const stack: number[][] = [];
  let current = [1, 0, 0, 1, 0, 0];
  const candidates: ImageCandidate[] = [];

  operatorList.fnArray.forEach((fn, index) => {
    const opArgs = operatorList.argsArray[index] || [];

    if (fn === saveOp) {
      stack.push([...current]);
      return;
    }

    if (fn === restoreOp) {
      current = stack.pop() || [1, 0, 0, 1, 0, 0];
      return;
    }

    if (fn === transformOp && opArgs.length >= 6 && opArgs.every((value) => typeof value === "number")) {
      current = matrixMultiply(current, opArgs as number[]);
      return;
    }

    if (!imageOps.has(fn)) return;

    const bbox = imageBBoxFromMatrix(current, args.width, args.height);
    if (!bbox) return;

    const areaRatio = (bbox.width * bbox.height) / Math.max(1, args.width * args.height);
    candidates.push({
      id: `page-${args.pageNumber}-image-${candidates.length + 1}`,
      pageNumber: args.pageNumber,
      bbox,
      pageWidth: args.width,
      pageHeight: args.height,
      confidence: Math.min(0.95, 0.55 + areaRatio * 3),
    });
  });

  return candidates;
}

export function normalizeLigatures(text: string) {
  return text
    .replace(/\uFB00/g, "ff")
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(/\uFB03/g, "ffi")
    .replace(/\uFB04/g, "ffl")
    .normalize("NFKC");
}

function buildLineText(tokens: Token[], avgFontSize: number) {
  const ordered = [...tokens].sort((a, b) => a.x - b.x || (a.sourceIndex ?? 0) - (b.sourceIndex ?? 0));
  const spaceWidth = Math.max(1, avgFontSize * 0.28);
  let text = "";

  ordered.forEach((token, index) => {
    const cleanText = normalizeLigatures(token.text);
    if (index === 0) {
      text += cleanText;
      return;
    }

    const previous = ordered[index - 1];
    const gap = token.x - (previous.x + previous.width);
    const shouldInsertSpace =
      gap > spaceWidth * 0.6 &&
      !/\s$/.test(text) &&
      !/^[,.;:!?%\])}]/.test(cleanText) &&
      !/[([{]$/.test(text);

    text += shouldInsertSpace ? ` ${cleanText}` : cleanText;
  });

  return text.replace(/[ \t]+/g, " ").trim();
}

export function createLine(tokens: Token[]): Line {
  const ordered = [...tokens].sort((a, b) => a.x - b.x);
  const bbox = combineBBoxes(ordered.map(tokenBBox));
  const avgFontSize = weightedAverage(
    ordered,
    (token) => token.fontSize,
    (token) => Math.max(1, token.text.length),
  );
  const baseline = median(ordered.map((token) => token.y + token.height));

  return {
    tokens: ordered,
    text: buildLineText(ordered, avgFontSize),
    bbox,
    baseline,
    avgFontSize,
    left: bbox.x0,
    right: bbox.x1,
    center: (bbox.x0 + bbox.x1) / 2,
    pageNumber: ordered[0]?.pageNumber ?? 0,
  };
}

/**
 * The gutter of a two-column page: a vertical strip near the middle that
 * almost no text crosses while both sides hold plenty of text. Tokens on
 * one baseline on both sides of it belong to different columns, and must
 * not be read as one line. Returns the strip's centre, or null.
 */
export function findColumnGutter(tokens: Token[]): number | null {
  // Rotated text (a margin stamp) has no meaningful horizontal extent.
  const upright = (token: Token) => !token.rawTransform || Math.abs(token.rawTransform[1] ?? 0) <= Math.abs(token.rawTransform[0] ?? 1) * 0.1;
  const text = tokens.filter((token) => token.width > 0 && token.text.trim().length > 0 && upright(token));
  if (text.length < 20) return null;
  const right = maxOf(text.map((token) => token.x + token.width));
  const left = minOf(text.map((token) => token.x));
  const width = right - left;
  if (width <= 0) return null;
  const fontSize = median(text.map((token) => token.fontSize)) || 10;
  const resolution = 1;
  const cells = Math.ceil(width / resolution) + 1;
  const coverage = new Uint16Array(cells);
  for (const token of text) {
    const from = Math.max(0, Math.floor((token.x - left) / resolution));
    const to = Math.min(cells - 1, Math.ceil((token.x + token.width - left) / resolution));
    for (let cell = from; cell < to; cell += 1) coverage[cell] += 1;
  }
  // Widest run of (almost) empty cells in the middle 30%-70% of the text block.
  const limit = Math.max(1, Math.floor(text.length * 0.04));
  let best: { start: number; end: number } | null = null;
  let runStart = -1;
  const from = Math.floor(cells * 0.3);
  const to = Math.ceil(cells * 0.7);
  for (let cell = from; cell <= to; cell += 1) {
    const empty = cell < to && coverage[cell]! <= limit;
    if (empty && runStart < 0) runStart = cell;
    if (!empty && runStart >= 0) {
      if (!best || cell - runStart > best.end - best.start) best = { start: runStart, end: cell };
      runStart = -1;
    }
  }
  if (!best || (best.end - best.start) * resolution < fontSize * 0.8) return null;
  const centre = left + ((best.start + best.end) / 2) * resolution;
  const leftCount = text.filter((token) => token.x + token.width <= centre).length;
  const rightCount = text.filter((token) => token.x >= centre).length;
  if (leftCount < text.length * 0.25 || rightCount < text.length * 0.25) return null;
  return centre;
}

export function buildLines(
  tokens: Token[],
  options: { yToleranceRatio?: number; minTolerancePx?: number } = {},
) {
  const yToleranceRatio = options.yToleranceRatio ?? 0.35;
  const minTolerancePx = options.minTolerancePx ?? 2;
  const sorted = [...tokens].sort((a, b) => {
    const pageDelta = a.pageNumber - b.pageNumber;
    if (pageDelta) return pageDelta;
    return a.y - b.y || (a.sourceIndex ?? 0) - (b.sourceIndex ?? 0);
  });
  const buckets: Token[][] = [];

  for (const token of sorted) {
    const baseline = token.y + token.height;
    const tolerance = Math.max(minTolerancePx, token.fontSize * yToleranceRatio);
    const bucket = buckets.find((candidate) => {
      if (candidate[0]?.pageNumber !== token.pageNumber) return false;
      const candidateBaseline = median(candidate.map((item) => item.y + item.height));
      const candidateBox = combineBBoxes(candidate.map(tokenBBox));
      const sameBaseline = Math.abs(candidateBaseline - baseline) <= tolerance;
      const sameVisualBand =
        verticalOverlapRatio(candidateBox, tokenBBox(token)) >= 0.52 &&
        Math.abs(candidateBox.y0 - token.y) <= Math.max(token.fontSize * 0.9, minTolerancePx * 2);

      return sameBaseline || sameVisualBand;
    });

    if (bucket) {
      bucket.push(token);
    } else {
      buckets.push([token]);
    }
  }

  const gutters = new Map<number, number | null>();
  const split: Token[][] = [];
  for (const bucket of buckets) {
    const pageNumber = bucket[0]!.pageNumber;
    if (!gutters.has(pageNumber)) gutters.set(pageNumber, findColumnGutter(sorted.filter((token) => token.pageNumber === pageNumber)));
    const gutter = gutters.get(pageNumber);
    if (gutter == null) {
      split.push(bucket);
      continue;
    }
    const left = bucket.filter((token) => token.x + token.width <= gutter);
    const right = bucket.filter((token) => token.x >= gutter);
    if (left.length && right.length && left.length + right.length === bucket.length) split.push(left, right);
    else split.push(bucket);
  }

  return split
    .map(createLine)
    .filter((line) => line.text.length > 0)
    .sort((a, b) => {
      const pageDelta = a.pageNumber - b.pageNumber;
      if (pageDelta) return pageDelta;
      const yDelta = a.baseline - b.baseline;
      return Math.abs(yDelta) > 1 ? yDelta : a.left - b.left;
    });
}

function buildHistogram(tokenFontSizes: { size: number; weight: number }[], binSize = 0.5) {
  if (!tokenFontSizes.length) return { bins: [] as { center: number; totalWeight: number }[], binSize };

  const min = minOf(tokenFontSizes.map((t) => t.size));
  const max = maxOf(tokenFontSizes.map((t) => t.size));
  const binCount = Math.max(1, Math.ceil((max - min) / binSize));
  const bins: { center: number; totalWeight: number }[] = [];

  for (let i = 0; i < binCount; i += 1) {
    bins.push({
      center: min + (i + 0.5) * binSize,
      totalWeight: 0,
    });
  }

  for (const token of tokenFontSizes) {
    const binIndex = Math.min(binCount - 1, Math.floor((token.size - min) / binSize));
    bins[binIndex].totalWeight += token.weight;
  }

  return { bins, binSize, min };
}

function smoothHistogram(bins: { center: number; totalWeight: number }[], windowSize = 3) {
  if (bins.length <= 1) return bins;
  const halfWindow = Math.floor(windowSize / 2);

  return bins.map((bin, index) => {
    let smoothedWeight = 0;
    let weightSum = 0;

    for (let offset = -halfWindow; offset <= halfWindow; offset += 1) {
      const neighborIndex = index + offset;
      if (neighborIndex >= 0 && neighborIndex < bins.length) {
        smoothedWeight += bins[neighborIndex].totalWeight;
        weightSum += 1;
      }
    }

    return {
      center: bin.center,
      totalWeight: smoothedWeight / weightSum,
    };
  });
}

function findPeaks(bins: { center: number; totalWeight: number }[], minWeightRatio = 0.08) {
  if (bins.length < 3) return bins.length ? [bins[0]] : [];

  const maxWeight = maxOf(bins.map((b) => b.totalWeight));
  const threshold = maxWeight * minWeightRatio;
  const peaks: { center: number; totalWeight: number }[] = [];

  for (let i = 1; i < bins.length - 1; i += 1) {
    if (
      bins[i].totalWeight >= threshold &&
      bins[i].totalWeight >= bins[i - 1].totalWeight &&
      bins[i].totalWeight >= bins[i + 1].totalWeight
    ) {
      peaks.push(bins[i]);
    }
  }

  if (!peaks.length && bins.length) {
    const maxIndex = bins.findIndex((b) => b.totalWeight === maxWeight);
    peaks.push(bins[maxIndex]);
  }

  return peaks.sort((a, b) => b.totalWeight - a.totalWeight);
}

function assignClusterLabel(
  clusterSize: number,
  bodySize: number,
  _clusterWeight: number,
  _allPeaks: { center: number; totalWeight: number }[],
): FontSizeCluster["label"] {
  const ratio = clusterSize / bodySize;

  if (ratio < 0.85) return "tiny";
  if (ratio >= 1.4) return "heading1";
  if (ratio >= 1.15) return "heading2";
  if (ratio >= 1.05) return "heading3";
  return "body";
}

function dominantExactSize(sizes: { size: number; weight: number }[], center: number, radius: number) {
  const weights = new Map<number, number>();
  for (const { size, weight } of sizes) {
    if (Math.abs(size - center) > radius) continue;
    const key = Math.round(size * 100) / 100;
    weights.set(key, (weights.get(key) ?? 0) + weight);
  }
  let best: number | undefined;
  let bestWeight = 0;
  for (const [size, weight] of weights) {
    if (weight > bestWeight) {
      best = size;
      bestWeight = weight;
    }
  }
  return best;
}

export function analyzeFontSizes(tokens: Token[]): FontSizeAnalysis {
  const tokenFontSizes = tokens.map((t) => ({
    size: t.fontSize,
    weight: Math.max(1, t.text.length),
  }));

  const { bins } = buildHistogram(tokenFontSizes);
  const smoothed = smoothHistogram(bins);
  const peaks = findPeaks(smoothed);

  if (!peaks.length || !tokens.length) {
    const fallback = median(tokens.map((t) => t.fontSize)) || 12;
    return {
      bodyFontSize: fallback,
      clusters: [{
        label: "body" as const,
        minSize: fallback * 0.85,
        maxSize: fallback * 1.15,
        representativeSize: fallback,
        tokenCount: tokens.length,
      }],
      headingThresholds: {
        h1Min: fallback * 1.35,
        h2Min: fallback * 1.18,
        h3Min: fallback * 1.08,
      },
    };
  }

  const dominantPeak = peaks.reduce((a, b) =>
    a.totalWeight > b.totalWeight ? a : b,
  );
  // The peak is a histogram bin centre (up to a bin off after smoothing);
  // body text compared against it at 1.08x must use the real size, so take
  // the most common exact size near the peak.
  const bodyFontSize = dominantExactSize(tokenFontSizes, dominantPeak.center, 0.75) ?? dominantPeak.center;

  const clusters: FontSizeCluster[] = [];

  for (const peak of peaks.sort((a, b) => a.center - b.center)) {
    const label = assignClusterLabel(peak.center, bodyFontSize, peak.totalWeight, peaks);
    // The cluster is the run of bins around its own peak that keep at least
    // 15% of the peak's weight (a global cut gave every cluster the range
    // of the whole document).
    const peakIndex = smoothed.reduce((best, bin, index) => (
      Math.abs(bin.center - peak.center) < Math.abs(smoothed[best]!.center - peak.center) ? index : best
    ), 0);
    const floor = (smoothed[peakIndex]?.totalWeight ?? 0) * 0.15;
    let low = peakIndex;
    let high = peakIndex;
    while (low > 0 && smoothed[low - 1]!.totalWeight >= floor && smoothed[low - 1]!.totalWeight <= smoothed[low]!.totalWeight) low -= 1;
    while (high < smoothed.length - 1 && smoothed[high + 1]!.totalWeight >= floor && smoothed[high + 1]!.totalWeight <= smoothed[high]!.totalWeight) high += 1;
    const clusterMin = smoothed.length ? smoothed[low]!.center : peak.center - 0.5;
    const clusterMax = smoothed.length ? smoothed[high]!.center : peak.center + 0.5;

    clusters.push({
      label,
      minSize: clusterMin,
      maxSize: clusterMax,
      representativeSize: peak.center,
      tokenCount: Math.round(peak.totalWeight),
    });
  }

  const heading1Cluster = clusters.find((c) => c.label === "heading1");
  const heading2Cluster = clusters.find((c) => c.label === "heading2");
  const heading3Cluster = clusters.find((c) => c.label === "heading3");

  // Body text is never heading-sized, whatever the clusters say.
  const h3Min = Math.max(bodyFontSize * 1.05, heading3Cluster ? heading3Cluster.minSize : bodyFontSize * 1.08);
  const h2Min = Math.max(h3Min, heading2Cluster ? heading2Cluster.minSize : bodyFontSize * 1.18);
  const h1Min = Math.max(h2Min, heading1Cluster ? heading1Cluster.minSize : bodyFontSize * 1.35);

  return {
    bodyFontSize,
    clusters,
    headingThresholds: { h1Min, h2Min, h3Min },
  };
}

export function computeDocumentStats(pages: PageModel[]): DocumentStats {
  const allTokens = pages.flatMap((page) => page.tokens);
  const fontSizeAnalysis = analyzeFontSizes(allTokens);
  const bodyFontSize = fontSizeAnalysis.bodyFontSize;

  const lines = pages.flatMap((page) => page.lines);
  const usefulLines = lines.filter((line) => line.text.length > 2);
  const pageWidth = median(pages.map((page) => page.width)) || 1;
  const pageHeight = median(pages.map((page) => page.height)) || 1;
  const lineGaps: number[] = [];

  for (const page of pages) {
    const pageLines = page.lines
      .filter((line) => line.avgFontSize <= bodyFontSize * 1.25)
      .sort((a, b) => a.baseline - b.baseline);

    for (let index = 1; index < pageLines.length; index += 1) {
      const gap = pageLines[index].bbox.y0 - pageLines[index - 1].bbox.y1;
      if (gap > 0 && gap < bodyFontSize * 4) {
        lineGaps.push(gap);
      }
    }
  }

  return {
    bodyFontSize,
    medianLineGap: median(lineGaps) || bodyFontSize * 0.35,
    bodyLeft: percentile(usefulLines.map((line) => line.left), 10),
    bodyRight: percentile(usefulLines.map((line) => line.right), 90),
    pageWidth,
    pageHeight,
    fontSizeAnalysis,
  };
}
