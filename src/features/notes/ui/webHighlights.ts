import { locateTextQuote, type TextQuote } from "../../../core/notes";

const MARK_SELECTOR = "mark[data-note-id]";

/** Text nodes of `root` in document order with their offsets in `root.textContent`. */
function textNodes(root: HTMLElement): Array<{ node: Text; start: number }> {
  const nodes: Array<{ node: Text; start: number }> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let current = walker.nextNode() as Text | null;
  while (current) {
    nodes.push({ node: current, start: offset });
    offset += current.data.length;
    current = walker.nextNode() as Text | null;
  }
  return nodes;
}

/** Offsets of a DOM range inside `root.textContent`, or null when outside it. */
export function rangeOffsets(root: HTMLElement, range: Range): { start: number; end: number } | null {
  if (!root.contains(range.commonAncestorContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  const end = start + range.toString().length;
  return end > start ? { start, end } : null;
}

export function clearNoteMarks(root: HTMLElement) {
  for (const mark of Array.from(root.querySelectorAll<HTMLElement>(MARK_SELECTOR))) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

export interface WebMark {
  noteId: string;
  quote: TextQuote;
  fill: string;
}

/**
 * Wraps each quoted passage in `<mark data-note-id>` (one per text node it
 * spans). Passages that can no longer be found are skipped.
 */
export function applyNoteMarks(root: HTMLElement, marks: WebMark[]) {
  clearNoteMarks(root);
  const located = marks
    .map((mark) => ({ mark, range: locateTextQuote(root.textContent ?? "", mark.quote) }))
    .filter((item): item is { mark: WebMark; range: { start: number; end: number } } => item.range !== null)
    .sort((a, b) => b.range.start - a.range.start);

  // From the end backwards, so earlier offsets stay valid while wrapping.
  for (const { mark, range } of located) {
    const nodes = textNodes(root);
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const entry = nodes[index];
      if (!entry) continue;
      const { node, start } = entry;
      const end = start + node.data.length;
      if (end <= range.start || start >= range.end) continue;
      const from = Math.max(0, range.start - start);
      const to = Math.min(node.data.length, range.end - start);
      if (to <= from || !node.data.slice(from, to).trim()) continue;
      const target = from > 0 ? node.splitText(from) : node;
      if (to - from < target.data.length) target.splitText(to - from);
      const element = document.createElement("mark");
      element.dataset.noteId = mark.noteId;
      element.className = "lx-note-mark";
      element.style.backgroundColor = mark.fill;
      target.parentNode?.insertBefore(element, target);
      element.appendChild(target);
    }
  }
}

export function flashNoteMark(root: HTMLElement, noteId: string): boolean {
  const marks = Array.from(root.querySelectorAll<HTMLElement>(`mark[data-note-id="${CSS.escape(noteId)}"]`));
  if (marks.length === 0) return false;
  marks[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
  for (const mark of marks) {
    mark.classList.remove("lx-note-flash");
    void mark.offsetWidth;
    mark.classList.add("lx-note-flash");
    window.setTimeout(() => mark.classList.remove("lx-note-flash"), 1800);
  }
  return true;
}
