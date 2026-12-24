import type { ChapterNode } from "./useChapterTracker";

/** Title of the chapter (outline entry of depth 0 or 1) a page belongs to. */
export function chapterTitleForPage(outline: ChapterNode[] | null | undefined, page: number): string | null {
  if (!outline?.length) return null;
  let best: ChapterNode | null = null;
  const visit = (nodes: ChapterNode[]) => {
    for (const node of nodes) {
      if (node.depth > 1) continue;
      if (node.page !== null && node.page <= page && (!best || node.page >= (best.page ?? 0))) best = node;
      visit(node.children);
    }
  };
  visit(outline);
  return (best as ChapterNode | null)?.title?.trim() || null;
}

/** First and last page of the chapter (depth 0 or 1) a page belongs to. */
export function chapterPages(outline: ChapterNode[] | null | undefined, page: number, total: number): { from: number; to: number } | null {
  const starts: number[] = [];
  const visit = (nodes: ChapterNode[]) => {
    for (const node of nodes) {
      if (node.depth > 1) continue;
      if (node.page !== null) starts.push(node.page);
      visit(node.children);
    }
  };
  visit(outline ?? []);
  const from = Math.max(...starts.filter((start) => start <= page));
  if (!Number.isFinite(from)) return null;
  const next = Math.min(...starts.filter((start) => start > page));
  return { from, to: Number.isFinite(next) ? next - 1 : total };
}
