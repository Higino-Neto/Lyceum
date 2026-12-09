import { isHeadingBlock, headingLabel, headingLines, type OutlineSection } from "./structure";
import { maxOf } from "../lyceum/arrays";
import type { Block } from "./types";

/** One bookmark of the PDF outline, resolved to a page (1-based). */
export interface PdfOutlineEntry {
  title: string;
  level: number;
  page: number;
  /** Top of the destination in top-down page coordinates, when the bookmark has one. */
  top?: number;
}

interface PdfJsOutlineItem {
  title?: string;
  dest?: unknown;
  items?: PdfJsOutlineItem[];
}

export interface PdfJsOutlineSource {
  getOutline?(): Promise<PdfJsOutlineItem[] | null>;
  getDestination?(id: string): Promise<unknown[] | null>;
  getPageIndex?(ref: unknown): Promise<number>;
}

/**
 * Reads the PDF outline (bookmarks) with every destination resolved to a
 * page number and, for /XYZ and /FitH destinations, a vertical position.
 * Bookmarks that cannot be resolved (URLs, broken references) are skipped.
 */
export async function readPdfOutline(
  pdf: PdfJsOutlineSource,
  pageHeight: (page: number) => number,
): Promise<PdfOutlineEntry[]> {
  if (!pdf.getOutline) return [];
  let items: PdfJsOutlineItem[] | null = null;
  try {
    items = await pdf.getOutline();
  } catch {
    return [];
  }
  const entries: PdfOutlineEntry[] = [];
  const visit = async (list: PdfJsOutlineItem[], level: number) => {
    for (const item of list) {
      const title = (item.title || "").replace(/\s+/g, " ").trim();
      const resolved = await resolveDestination(pdf, item.dest);
      if (title && resolved) {
        const top = resolved.y === undefined ? undefined : Math.max(0, pageHeight(resolved.page) - resolved.y);
        entries.push({ title, level, page: resolved.page, top });
      }
      if (item.items?.length) await visit(item.items, title && resolved ? level + 1 : level);
    }
  };
  await visit(items || [], 1);
  return entries;
}

async function resolveDestination(pdf: PdfJsOutlineSource, dest: unknown): Promise<{ page: number; y?: number } | null> {
  try {
    let explicit = dest;
    if (typeof explicit === "string") explicit = pdf.getDestination ? await pdf.getDestination(explicit) : null;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const target = explicit[0];
    let index: number | null = null;
    if (typeof target === "number") index = target;
    else if (target && typeof target === "object" && pdf.getPageIndex) index = await pdf.getPageIndex(target);
    if (index === null || !Number.isFinite(index)) return null;
    const kind = (explicit[1] as { name?: string } | undefined)?.name;
    const y = kind === "XYZ" ? explicit[3] : kind === "FitH" || kind === "FitBH" ? explicit[2] : undefined;
    return { page: index + 1, y: typeof y === "number" ? y : undefined };
  } catch {
    return null;
  }
}

/** Bottom of a block's first line: a destination points at or above it. */
function blockFirstLineBottom(block: Block) {
  const first = block.children.find((child) => "lines" in child);
  return first && "lines" in first ? first.lines[0]?.bbox.y1 ?? block.bbox?.y1 ?? 0 : block.bbox?.y1 ?? 0;
}

function simplify(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");
}

function titleMatches(block: Block, title: string) {
  const label = simplify(block.text || headingLabel(headingLines(block)));
  const wanted = simplify(title);
  if (!label || !wanted) return false;
  return label === wanted || label.endsWith(wanted) || wanted.endsWith(label) || label.startsWith(wanted);
}

/**
 * Index of the block where an outline entry begins: a heading on the
 * destination page whose text matches the bookmark, else the first block
 * whose first line is not above the destination's position, else the page's first block.
 */
function entryStart(blocks: Block[], entry: PdfOutlineEntry, from: number): number {
  let firstOnPage = -1;
  let firstBelow = -1;
  for (let index = from; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    if (block.pageRange.start < entry.page) continue;
    if (block.pageRange.start > entry.page) break;
    if (firstOnPage < 0) firstOnPage = index;
    if (isHeadingBlock(block) && titleMatches(block, entry.title)) return index;
    if (firstBelow < 0 && entry.top !== undefined && blockFirstLineBottom(block) > entry.top) firstBelow = index;
  }
  if (firstBelow >= 0) return firstBelow;
  if (firstOnPage >= 0) return firstOnPage;
  // Nothing on the page (a blank or image-only page): the next block.
  for (let index = from; index < blocks.length; index += 1) {
    if (blocks[index]!.pageRange.start >= entry.page) return index;
  }
  return blocks.length;
}

/**
 * Sections from the PDF outline: one per bookmark, nested by bookmark
 * depth. Bookmarks that land on the same block (a part and its first
 * chapter) share a file; content before the first bookmark is a front
 * section. Returns null when the outline is unusable (too few bookmarks
 * resolved, or not in reading order), so the heuristic outline is used.
 */
export function buildSectionsFromOutline(blocks: Block[], outline: PdfOutlineEntry[]): OutlineSection[] | null {
  if (outline.length < 2 || blocks.length === 0) return null;
  const ordered = [...outline].sort((a, b) => a.page - b.page || (a.top ?? 0) - (b.top ?? 0));
  const inversions = outline.filter((entry, index) => index > 0 && entry.page < outline[index - 1]!.page).length;
  if (inversions > outline.length * 0.2) return null;

  const starts: Array<{ entry: PdfOutlineEntry; index: number }> = [];
  let cursor = 0;
  for (const entry of ordered) {
    const index = entryStart(blocks, entry, cursor);
    starts.push({ entry, index });
    cursor = Math.min(index, blocks.length);
  }

  const sections: OutlineSection[] = [];
  const firstStart = starts[0]!.index;
  if (firstStart > 0) {
    const front = blocks.slice(0, firstStart);
    sections.push({
      type: "section",
      level: 1,
      front: true,
      children: front,
      pageRange: { start: front[0]!.pageRange.start, end: maxOf(front.map((block) => block.pageRange.end)) },
    });
  }
  let pending: Array<{ title: string; level: number }> = [];
  starts.forEach(({ entry, index }, position) => {
    const end = position + 1 < starts.length ? starts[position + 1]!.index : blocks.length;
    if (end <= index) {
      pending.push({ title: entry.title, level: entry.level });
      return;
    }
    const children = blocks.slice(index, end);
    sections.push({
      type: "section",
      title: entry.title,
      level: entry.level,
      children,
      pageRange: { start: children[0]!.pageRange.start, end: maxOf(children.map((block) => block.pageRange.end)) },
      ...(pending.length ? { leadingTocEntries: pending } : {}),
    });
    pending = [];
  });
  return sections;
}
