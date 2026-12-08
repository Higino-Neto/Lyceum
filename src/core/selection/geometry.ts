/**
 * Pure geometry for drawing a text selection as clean, per-line boxes.
 *
 * Input: the raw client rects of the selected text (one or more per text run,
 * already in a common coordinate space, e.g. relative to a PDF text layer).
 * Output: one box per visual line segment that
 *  - covers the glyphs of the line and nothing else (whitespace at either end
 *    of a line never widens a box; small gaps between words are bridged);
 *  - never overlaps another box (overlapping translucent boxes would paint a
 *    darker band);
 *  - meets the box of the next line of the same paragraph half-way through
 *    the leading, so a multi-line selection reads as one continuous block;
 *  - carries which corners are exposed so only outer corners are rounded.
 *
 * No DOM access: callers measure, this module decides. Shared by the desktop
 * PDF viewer overlay (bundled into the PDF.js iframe through
 * src/core/pdf-reader-core) and testable in isolation.
 */

export interface SelectionRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** True for runs made only of whitespace: they may bridge, never extend. */
  whitespace?: boolean;
}

export interface SelectionClip {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Exposed-corner flags: top-left, top-right, bottom-right, bottom-left. */
export interface SelectionCorners {
  tl: boolean;
  tr: boolean;
  br: boolean;
  bl: boolean;
}

export interface SelectionBox {
  left: number;
  top: number;
  width: number;
  height: number;
  corners: SelectionCorners;
}

export interface SelectionBoxOptions {
  /** Horizontal gaps up to `gapFactor x line height` are bridged. */
  gapFactor?: number;
  /** Vertical gaps up to `seamFactor x line height` are closed between lines. */
  seamFactor?: number;
  /** Two rects share a line when they overlap by this share of the smaller height. */
  lineOverlap?: number;
  /** Rects shorter than this share of the line's tallest rect never grow the line vertically. */
  coreHeightRatio?: number;
  /** Optional bounds every box is clipped to (e.g. the text layer). */
  clip?: SelectionClip;
  /** Corner radius used to decide whether a corner is visibly exposed. */
  radius?: number;
}

const DEFAULTS = {
  gapFactor: 0.9,
  seamFactor: 0.6,
  lineOverlap: 0.5,
  coreHeightRatio: 0.75,
  radius: 3,
} as const;

const MIN_SIZE = 0.5;

interface Line {
  top: number;
  bottom: number;
  rects: SelectionRect[];
}

interface WorkBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Height before seams/overlaps were resolved; used for size comparisons. */
  lineHeight: number;
  snappedTop: boolean;
  snappedBottom: boolean;
}

function verticalOverlap(a: { top: number; bottom: number }, b: { top: number; bottom: number }) {
  return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
}

function horizontalOverlap(a: { left: number; right: number }, b: { left: number; right: number }) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left);
}

function isUsable(rect: SelectionRect) {
  return (
    Number.isFinite(rect.left) && Number.isFinite(rect.top) &&
    Number.isFinite(rect.right) && Number.isFinite(rect.bottom) &&
    rect.right - rect.left >= MIN_SIZE && rect.bottom - rect.top >= MIN_SIZE
  );
}

function clipRect(rect: SelectionRect, clip: SelectionClip | undefined): SelectionRect {
  if (!clip) return rect;
  return {
    left: Math.max(clip.left, rect.left),
    top: Math.max(clip.top, rect.top),
    right: Math.min(clip.right, rect.right),
    bottom: Math.min(clip.bottom, rect.bottom),
    whitespace: rect.whitespace,
  };
}

/** Groups rects into visual lines by vertical overlap (robust to sub/superscripts). */
export function groupSelectionLines(rects: SelectionRect[], lineOverlap: number = DEFAULTS.lineOverlap): Line[] {
  const sorted = [...rects].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: Line[] = [];
  for (const rect of sorted) {
    const height = rect.bottom - rect.top;
    let best: Line | null = null;
    let bestShare = 0;
    // Only the most recent lines can overlap a rect sorted by top.
    for (let index = lines.length - 1; index >= 0 && index >= lines.length - 4; index -= 1) {
      const line = lines[index]!;
      const share = verticalOverlap(line, rect) / Math.max(MIN_SIZE, Math.min(height, line.bottom - line.top));
      if (share > bestShare) {
        bestShare = share;
        best = line;
      }
    }
    if (best && bestShare >= lineOverlap) {
      best.rects.push(rect);
      best.top = Math.min(best.top, rect.top);
      best.bottom = Math.max(best.bottom, rect.bottom);
    } else {
      lines.push({ top: rect.top, bottom: rect.bottom, rects: [rect] });
    }
  }
  return lines;
}

/** Splits one line into boxes: bridges word gaps, trims edge whitespace, keeps columns apart. */
function boxesForLine(line: Line, gapFactor: number, coreHeightRatio: number): WorkBox[] {
  const tallest = Math.max(...line.rects.map((rect) => rect.bottom - rect.top));
  const core = line.rects.filter((rect) => rect.bottom - rect.top >= tallest * coreHeightRatio);
  const top = Math.min(...core.map((rect) => rect.top));
  const bottom = Math.max(...core.map((rect) => rect.bottom));
  const lineHeight = bottom - top;
  const maxGap = Math.max(2, lineHeight * gapFactor);

  const intervals = [...line.rects].sort((a, b) => a.left - b.left);
  const boxes: WorkBox[] = [];
  // `inkLeft/inkRight` track glyph runs only, so leading/trailing whitespace
  // can bridge two words but never widen the box past the last glyph.
  let current: { reach: number; inkLeft: number; inkRight: number } | null = null;
  const flush = () => {
    if (current && current.inkRight - current.inkLeft >= MIN_SIZE) {
      boxes.push({
        left: current.inkLeft,
        right: current.inkRight,
        top,
        bottom,
        lineHeight,
        snappedTop: false,
        snappedBottom: false,
      });
    }
    current = null;
  };
  for (const rect of intervals) {
    if (current && rect.left > current.reach + maxGap) flush();
    if (!current) {
      current = { reach: rect.right, inkLeft: Infinity, inkRight: -Infinity };
    } else {
      current.reach = Math.max(current.reach, rect.right);
    }
    if (!rect.whitespace) {
      current.inkLeft = Math.min(current.inkLeft, rect.left);
      current.inkRight = Math.max(current.inkRight, rect.right);
    }
  }
  flush();
  return boxes;
}

/**
 * Removes overlaps between boxes of different lines. Similar-sized boxes
 * (two lines of body text) split the overlap half-way; a small box (an
 * exponent, a fraction numerator) yields to the larger one.
 */
function resolveOverlaps(boxes: WorkBox[]) {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (horizontalOverlap(a, b) <= MIN_SIZE) continue;
      const overlap = verticalOverlap(a, b);
      if (overlap <= 0) continue;
      const [upper, lower] = a.top <= b.top ? [a, b] : [b, a];
      const ratio = Math.min(upper.lineHeight, lower.lineHeight) / Math.max(upper.lineHeight, lower.lineHeight);
      if (ratio >= 0.7 && lower.bottom > upper.bottom && lower.top > upper.top) {
        const middle = (Math.max(upper.top, lower.top) + Math.min(upper.bottom, lower.bottom)) / 2;
        upper.bottom = middle;
        lower.top = middle;
        upper.snappedBottom = true;
        lower.snappedTop = true;
        continue;
      }
      const small = upper.lineHeight < lower.lineHeight ? upper : lower;
      const large = small === upper ? lower : upper;
      if (small.top >= large.top && small.bottom <= large.bottom) {
        // Fully inside the larger line vertically: it adds nothing where they meet.
        if (small.left >= large.left && small.right <= large.right) {
          small.bottom = small.top; // dropped below
        } else if (small.left < large.left) {
          small.right = Math.min(small.right, large.left);
        } else {
          small.left = Math.max(small.left, large.right);
        }
      } else if (small.top < large.top) {
        small.bottom = Math.min(small.bottom, large.top);
      } else {
        small.top = Math.max(small.top, large.bottom);
      }
    }
  }
}

/** Closes the leading between consecutive lines of the same paragraph. */
function closeSeams(boxes: WorkBox[], seamFactor: number) {
  const byTop = [...boxes].sort((a, b) => a.top - b.top);
  for (let i = 0; i < byTop.length; i += 1) {
    const upper = byTop[i]!;
    let next: WorkBox | null = null;
    let nextGap = Infinity;
    for (let j = i + 1; j < byTop.length; j += 1) {
      const lower = byTop[j]!;
      if (horizontalOverlap(upper, lower) <= MIN_SIZE) continue;
      const gap = lower.top - upper.bottom;
      if (gap >= -MIN_SIZE && gap < nextGap) {
        next = lower;
        nextGap = gap;
      }
    }
    if (!next || nextGap <= 0) continue;
    const ratio = Math.min(upper.lineHeight, next.lineHeight) / Math.max(upper.lineHeight, next.lineHeight);
    if (ratio < 0.7 || nextGap > seamFactor * Math.min(upper.lineHeight, next.lineHeight)) continue;
    if (upper.snappedBottom || next.snappedTop) continue;
    const middle = upper.bottom + nextGap / 2;
    upper.bottom = middle;
    next.top = middle;
    upper.snappedBottom = true;
    next.snappedTop = true;
  }
}

/**
 * A corner is hidden when the box it is snapped to continues (within a
 * radius) past it: rounding it would cut a notch into a continuous block.
 */
function coversCorner(boxes: WorkBox[], self: WorkBox, side: "left" | "right", edge: "top" | "bottom", radius: number) {
  const y = edge === "top" ? self.top : self.bottom;
  return boxes.some((other) => {
    if (other === self) return false;
    if (Math.abs((edge === "top" ? other.bottom : other.top) - y) > MIN_SIZE) return false;
    return side === "left"
      ? other.left <= self.left + radius && other.right > self.left
      : other.right >= self.right - radius && other.left < self.right;
  });
}

/**
 * Turns raw selection rects into clean, non-overlapping, glyph-tight line
 * boxes. Zero-sized and non-finite rects are dropped.
 */
export function buildSelectionBoxes(rects: SelectionRect[], options: SelectionBoxOptions = {}): SelectionBox[] {
  const gapFactor = options.gapFactor ?? DEFAULTS.gapFactor;
  const seamFactor = options.seamFactor ?? DEFAULTS.seamFactor;
  const coreHeightRatio = options.coreHeightRatio ?? DEFAULTS.coreHeightRatio;
  const radius = options.radius ?? DEFAULTS.radius;
  const usable = rects.map((rect) => clipRect(rect, options.clip)).filter(isUsable);
  if (usable.length === 0) return [];

  const lines = groupSelectionLines(usable, options.lineOverlap ?? DEFAULTS.lineOverlap);
  const boxes = lines.flatMap((line) => boxesForLine(line, gapFactor, coreHeightRatio));
  resolveOverlaps(boxes);
  closeSeams(boxes, seamFactor);

  const kept = boxes.filter((box) => box.right - box.left >= MIN_SIZE && box.bottom - box.top >= MIN_SIZE);
  kept.sort((a, b) => a.top - b.top || a.left - b.left);
  return kept.map((box) => ({
    left: box.left,
    top: box.top,
    width: box.right - box.left,
    height: box.bottom - box.top,
    corners: {
      tl: !(box.snappedTop && coversCorner(kept, box, "left", "top", radius)),
      tr: !(box.snappedTop && coversCorner(kept, box, "right", "top", radius)),
      br: !(box.snappedBottom && coversCorner(kept, box, "right", "bottom", radius)),
      bl: !(box.snappedBottom && coversCorner(kept, box, "left", "bottom", radius)),
    },
  }));
}

/** Replaces a rect's vertical extent with a known glyph band (em box of its run). */
export function withVerticalBand<T extends { top: number; bottom: number }>(
  rect: T,
  band: { top: number; bottom: number } | null | undefined,
): T {
  if (!band || band.bottom - band.top < MIN_SIZE) return rect;
  return { ...rect, top: band.top, bottom: band.bottom };
}
