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
