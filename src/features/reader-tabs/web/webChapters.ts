import type { LiveHeading } from "./liveSelectionBridge";
import { webPageKey } from "./webMode";

/**
 * A web page's headings as a chapter tree, in the same shape as the PDF
 * outline so the same chapter panel shows both. `page` is the heading's
 * position + 1 (what the panel navigates to); ids come from the heading text
 * so "read" marks survive reloads and small page changes.
 */
export interface WebChapterNode {
  id: string;
  title: string;
  page: number;
  depth: number;
  hasChildren: boolean;
  children: WebChapterNode[];
}

export function buildWebChapterTree(headings: LiveHeading[]): WebChapterNode[] {
  const roots: WebChapterNode[] = [];
  const stack: Array<{ level: number; node: WebChapterNode }> = [];
  const seen = new Map<string, number>();
  // A page with a single h1 (its title) above h2 sections: the h1 is not a chapter of its own.
  const h1Count = headings.filter((heading) => heading.level === 1).length;
  const skipTitle = h1Count === 1 && headings.some((heading) => heading.level > 1);
  headings.forEach((heading, index) => {
    if (skipTitle && heading.level === 1) return;
    const base = `${heading.level}:${heading.text.toLowerCase()}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    while (stack.length > 0 && stack[stack.length - 1]!.level >= heading.level) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    const node: WebChapterNode = {
      id: count === 0 ? base : `${base}#${count}`,
      title: heading.text,
      page: index + 1,
      depth: parent ? parent.depth + 1 : 0,
      hasChildren: false,
      children: [],
    };
    if (parent) {
      parent.children.push(node);
      parent.hasChildren = true;
    } else {
      roots.push(node);
    }
    stack.push({ level: heading.level, node });
  });
  return roots;
}

/** The chapter the reader is in: the deepest node whose heading is at or above `headingIndex`. */
export function currentWebChapterId(tree: WebChapterNode[], headingIndex: number): string | null {
  let best: WebChapterNode | null = null;
  const visit = (nodes: WebChapterNode[]) => {
    for (const node of nodes) {
      if (node.page - 1 <= headingIndex && (!best || node.page >= best.page)) best = node;
      visit(node.children);
    }
  };
  visit(tree);
  return (best as WebChapterNode | null)?.id ?? null;
}

/** Storage key for the chapter marks of a page (shared ChapterStorage, its own namespace). */
export function webChapterStorageKey(url: string): string {
  return `web:${webPageKey(url)}`;
}

const ARTICLE_PROGRESS_KEY = "lyceum-web-article-progress";
const MAX_ARTICLE_ENTRIES = 300;

/** Scrolled fraction of a page in reading mode (the live mode keeps its own, richer position). */
export function loadArticleProgress(url: string): number | null {
  try {
    const map = JSON.parse(localStorage.getItem(ARTICLE_PROGRESS_KEY) ?? "{}") as Record<string, unknown>;
    const value = map[webPageKey(url)];
    return typeof value === "number" && value > 0.005 && value <= 1 ? value : null;
  } catch {
    return null;
  }
}

export function saveArticleProgress(url: string, fraction: number): void {
  try {
    const map = JSON.parse(localStorage.getItem(ARTICLE_PROGRESS_KEY) ?? "{}") as Record<string, number>;
    const key = webPageKey(url);
    delete map[key];
    map[key] = Math.round(Math.min(1, Math.max(0, fraction)) * 10000) / 10000;
    const entries = Object.entries(map);
    localStorage.setItem(ARTICLE_PROGRESS_KEY, JSON.stringify(Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_ARTICLE_ENTRIES)))));
  } catch {
    // Position is a convenience.
  }
}
