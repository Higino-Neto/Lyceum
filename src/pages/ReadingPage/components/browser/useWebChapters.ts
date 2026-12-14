import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LiveHeading } from "../../../../features/reader-tabs/web/liveSelectionBridge";
import { buildWebChapterTree, currentWebChapterId, webChapterStorageKey, type WebChapterNode } from "../../../../features/reader-tabs/web/webChapters";
import { loadChapterState, saveChapterState } from "../pdf-reader/chapters/ChapterStorage";
import type { ChapterTracker } from "../pdf-reader/chapters/useChapterTracker";

function countNodes(nodes: WebChapterNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countNodes(node.children), 0);
}

function countRead(nodes: WebChapterNode[], read: Record<string, boolean>): number {
  return nodes.reduce((total, node) => total + (read[node.id] ? 1 : 0) + countRead(node.children, read), 0);
}

function subtreeIds(nodes: WebChapterNode[], id: string): string[] | null {
  for (const node of nodes) {
    if (node.id === id) {
      const ids: string[] = [];
      const collect = (item: WebChapterNode) => {
        ids.push(item.id);
        item.children.forEach(collect);
      };
      collect(node);
      return ids;
    }
    const found = subtreeIds(node.children, id);
    if (found) return found;
  }
  return null;
}

/**
 * The chapter panel's model for a web page (live or reading mode): headings
 * become chapters, marks are remembered per page like a PDF's, and clicking a
 * chapter scrolls the page to its heading.
 */
export function useWebChapters(
  url: string,
  headings: LiveHeading[] | null,
  headingIndex: number,
  gotoHeading: (index: number, label: string) => void,
): { tracker: ChapterTracker; currentId: string | null } {
  const storageKey = webChapterStorageKey(url);
  const [state, setState] = useState(() => loadChapterState(storageKey));
  const loadedKey = useRef(storageKey);

  useEffect(() => {
    if (loadedKey.current === storageKey) return;
    loadedKey.current = storageKey;
    setState(loadChapterState(storageKey));
  }, [storageKey]);

  const outline = useMemo(() => (headings ? buildWebChapterTree(headings) : null), [headings]);
  const outlineRef = useRef(outline);
  outlineRef.current = outline;

  // New pages open with every section expanded; the reader's choices are kept after that.
  const expandedMap = useMemo(() => {
    if (!outline) return state.expanded;
    const result: Record<string, boolean> = {};
    const visit = (nodes: WebChapterNode[]) => nodes.forEach((node) => {
      if (node.hasChildren) result[node.id] = state.expanded[node.id] ?? true;
      visit(node.children);
    });
    visit(outline);
    return result;
  }, [outline, state.expanded]);

  const update = useCallback((next: (current: typeof state) => typeof state) => {
    setState((current) => {
      const value = next(current);
      saveChapterState(loadedKey.current, value);
      return value;
    });
  }, []);

  const toggleRead = useCallback((id: string) => update((current) => {
    const ids = subtreeIds(outlineRef.current ?? [], id) ?? [id];
    const value = !current.read[id];
    const read = { ...current.read };
    ids.forEach((target) => {
      if (value) read[target] = true;
      else delete read[target];
    });
    return { ...current, read };
  }), [update]);

  const setExpanded = useCallback((id: string, value: boolean) => update((current) => ({ ...current, expanded: { ...current.expanded, [id]: value } })), [update]);
  const toggleExpanded = useCallback((id: string) => setExpanded(id, !(expandedMap[id] ?? true)), [expandedMap, setExpanded]);

  const goToPage = useCallback((page: number | null) => {
    if (!page || !headings) return;
    const heading = headings[page - 1];
    if (heading) gotoHeading(page - 1, heading.text);
  }, [gotoHeading, headings]);

  const totalCount = outline ? countNodes(outline) : 0;
  const readCount = outline ? countRead(outline, state.read) : 0;
  const tracker: ChapterTracker = {
    outline,
    loading: headings === null,
    error: null,
    hasOutline: Boolean(outline && outline.length > 0),
    readMap: state.read,
    expandedMap,
    toggleRead,
    toggleExpanded,
    setExpanded,
    goToPage,
    totalCount,
    readCount,
    progress: totalCount > 0 ? Math.round((readCount / totalCount) * 100) : 0,
  };
  const currentId = outline ? currentWebChapterId(outline, headingIndex) : null;
  return { tracker, currentId };
}
