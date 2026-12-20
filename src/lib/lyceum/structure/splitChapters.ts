/**
 * Splits large chapters into several files.
 *
 * A single-file HTML book, or a chapter of several megabytes, is slow to
 * open in readers and on e-ink devices, and some refuse files above a few
 * hundred kilobytes. Chapters are split at headings (when asked) and at
 * block boundaries once a part reaches the size limit. Every reference into
 * a moved element is rewritten: links in all chapters, the TOC and the page
 * map. The first part keeps the original file name, so references to the
 * file without a fragment still land on its start.
 */
import { minOf } from "../arrays";
import { parseXmlDocument, serializeXhtmlDocument, serializeXml } from "../dom/sharedDom";
import type { LyceumTextualChapter, LyceumTextualContent, LyceumTocItem } from "../schema/types";

export interface SplitChaptersOptions {
  /** Largest chapter file, in bytes of XHTML; 0 or less disables size splitting. */
  maxBytes: number;
  /** Start a new file at the top heading rank (h1-h4) that occurs more than once, also at sections that open with one. */
  splitAtHeadings?: boolean;
  /** Add TOC entries for the headings of split chapters (the split rank and two below), nested by rank. */
  headingToc?: boolean;
}

export interface SplitChaptersResult {
  textual: LyceumTextualContent;
  /** Number of chapters that were split, and files written for them. */
  splitChapters: number;
  addedFiles: number;
}

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const WRAPPERS = new Set(["div", "section", "article", "main"]);
const SPLIT_RANKS = ["h1", "h2", "h3", "h4"];
const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6"];

function byteLength(text: string) {
  return Buffer.byteLength(text, "utf8");
}

/**
 * The child nodes, without touching `childNodes`: once read, jsdom keeps that
 * live list up to date on every removal, which made moving the thousands of
 * paragraphs of a huge chapter quadratic.
 */
function childNodesOf(node: Node) {
  const nodes: Node[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) nodes.push(child);
  return nodes;
}

function elementChildren(element: Element) {
  return childNodesOf(element).filter((node): node is Element => node.nodeType === 1);
}

/** The heading a node opens with: itself, or the first element of a section. */
function openingHeading(node: Node): string | null {
  if (node.nodeType !== 1) return null;
  const element = node as Element;
  if (/^h[1-6]$/.test(element.localName)) return element.localName;
  if (!WRAPPERS.has(element.localName)) return null;
  const first = elementChildren(element)[0];
  return first ? openingHeading(first) : null;
}

function hasText(nodes: Node[]) {
  return nodes.some((node) => (node.textContent || "").trim().length > 0 || (node.nodeType === 1 && (node as Element).querySelector?.("img, svg, image, video, audio, table, math")));
}

function partHref(href: string, index: number) {
  if (index === 0) return href;
  const dot = href.lastIndexOf(".");
  const stem = dot > href.lastIndexOf("/") ? href.slice(0, dot) : href;
  const extension = dot > href.lastIndexOf("/") ? href.slice(dot) : ".xhtml";
  return `${stem}-part${String(index + 1).padStart(3, "0")}${extension}`;
}

function directoryOf(href: string) {
  const slash = href.lastIndexOf("/");
  return slash >= 0 ? href.slice(0, slash + 1) : "";
}

function resolveHref(base: string, target: string) {
  const parts = (directoryOf(base) + target).split("/");
  const output: string[] = [];
  for (const part of parts) {
    if (part === "..") output.pop();
    else if (part !== "." && part !== "") output.push(part);
  }
  return output.join("/");
}

function relativeHref(from: string, to: string) {
  const fromParts = directoryOf(from).split("/").filter(Boolean);
  const toParts = to.split("/");
  let common = 0;
  while (common < fromParts.length && common < toParts.length - 1 && fromParts[common] === toParts[common]) common += 1;
  return [...fromParts.slice(common).map(() => ".."), ...toParts.slice(common)].join("/");
}

/** A node of the split sequence and the wrappers (below the body chain) it sits in. */
interface Item {
  node: Node;
  path: Element[];
}

interface Part {
  items: Item[];
  bytes: number;
}

/** Heading ranks that open two or more of the nodes. */
function repeatedRank(nodes: Node[]) {
  const openings = nodes.map(openingHeading);
  return SPLIT_RANKS.find((rank) => openings.filter((tag) => tag === rank).length >= 2) ?? null;
}

/**
 * Body content split into parts. Single wrapper elements around the whole
 * body (a div or section holding everything) are looked through and
 * re-created around every part; so is a wrapper that holds the chapter
 * headings among other content, or that alone exceeds the size limit.
 */
function splitBody(document: Document, options: SplitChaptersOptions) {
  const body = document.getElementsByTagNameNS(XHTML_NS, "body")[0] ?? document.getElementsByTagName("body")[0];
  if (!body) return null;
  const wrappers: Element[] = [];
  let container: Element = body;
  for (;;) {
    const elements = elementChildren(container);
    const textOutside = childNodesOf(container).some((node) => node.nodeType === 3 && (node.textContent || "").trim());
    if (elements.length !== 1 || textOutside || !WRAPPERS.has(elements[0]!.localName)) break;
    container = elements[0]!;
    wrappers.push(container);
  }
  const sizeOf = (node: Node) => (node.nodeType === 1 ? byteLength(serializeXml(node)) : byteLength(node.textContent || ""));

  // Split at the top heading rank that occurs more than once (a book's
  // single h1 title does not count), so a book of h2 chapters is not also
  // cut at every h3 subsection.
  let items: Item[] = childNodesOf(container).map((node) => ({ node, path: [] }));
  let splitRank = options.splitAtHeadings ? repeatedRank(items.map((item) => item.node)) : null;
  for (let depth = 0; depth < 4; depth += 1) {
    let expanded = false;
    items = items.flatMap((item) => {
      if (item.node.nodeType !== 1 || !WRAPPERS.has((item.node as Element).localName)) return [item];
      const inner = childNodesOf(item.node);
      const holdsHeadings = options.splitAtHeadings && !splitRank && repeatedRank(inner) !== null;
      const tooBig = options.maxBytes > 0 && sizeOf(item.node) > options.maxBytes;
      if (!holdsHeadings && !tooBig) return [item];
      expanded = true;
      return inner.map((node) => ({ node, path: [...item.path, item.node as Element] }));
    });
    if (options.splitAtHeadings && !splitRank) splitRank = repeatedRank(items.map((item) => item.node));
    if (!expanded) break;
  }

  const parts: Part[] = [{ items: [], bytes: 0 }];
  const hasContent = (part: Part) => hasText(part.items.map((item) => item.node));
  for (const item of items) {
    const current = parts[parts.length - 1]!;
    const size = sizeOf(item.node);
    const headingBreak = splitRank !== null && openingHeading(item.node) === splitRank && hasContent(current);
    const sizeBreak = options.maxBytes > 0 && current.bytes > 0 && current.bytes + size > options.maxBytes && hasContent(current) && item.node.nodeType === 1;
    if (headingBreak || sizeBreak) parts.push({ items: [item], bytes: size });
    else {
      current.items.push(item);
      current.bytes += size;
    }
  }
  return { body, container, wrappers, parts, splitRank };
}

function headingTitle(nodes: Node[]) {
  for (const node of nodes) {
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const heading = /^h[1-6]$/.test(element.localName) ? element : element.querySelector("h1, h2, h3, h4, h5, h6");
    const text = heading?.textContent?.replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  return "";
}

/** Splits the chapters of a textual package; returns it unchanged when nothing needs splitting. */
export function splitLargeChapters(textual: LyceumTextualContent, options: SplitChaptersOptions): SplitChaptersResult {
  const chapters: LyceumTextualChapter[] = [];
  // Original chapter href -> (anchor id -> new href); "" maps the file itself.
  const moved = new Map<string, Map<string, string>>();
  const replacements = new Map<string, LyceumTextualChapter[]>();
  const headingEntries = new Map<string, LyceumTocItem[]>();
  let splitChapters = 0;
  let addedFiles = 0;
  const usedIds = new Set(textual.chapters.map((chapter) => chapter.id));

  for (const chapter of textual.chapters) {
    const tooBig = options.maxBytes > 0 && byteLength(chapter.xhtml) > options.maxBytes;
    const mayHaveHeadings = options.splitAtHeadings && /<h[1-4][\s>]/i.test(chapter.xhtml);
    if (!tooBig && !mayHaveHeadings) {
      chapters.push(chapter);
      continue;
    }
    let document: Document;
    try {
      document = parseXmlDocument(chapter.xhtml);
    } catch {
      chapters.push(chapter);
      continue;
    }
    const split = splitBody(document, options);
    if (!split || split.parts.length < 2) {
      chapters.push(chapter);
      continue;
    }

    splitChapters += 1;
    addedFiles += split.parts.length - 1;
    const anchors = new Map<string, string>();
    const parts: LyceumTextualChapter[] = [];
    const tocItems: LyceumTocItem[] = [];
    let generated = 0;
    const placedIds = new Set<Element>();
    let currentBody: Element = split.body;
    split.parts.forEach((part, index) => {
      const href = partHref(chapter.href, index);
      // Rebuild the body: the wrapper chain, then this part's nodes inside
      // copies of the wrappers they came from. A wrapper's id goes on its
      // first copy only.
      const body = split.body.cloneNode(false) as Element;
      currentBody.replaceWith(body);
      currentBody = body;
      const copyOf = (wrapper: Element, parent: Element) => {
        const copy = wrapper.cloneNode(false) as Element;
        if (placedIds.has(wrapper)) copy.removeAttribute("id");
        else {
          placedIds.add(wrapper);
          if (wrapper.id) anchors.set(wrapper.id, href);
        }
        parent.appendChild(copy);
        return copy;
      };
      let root: Element = body;
      for (const wrapper of split.wrappers) root = copyOf(wrapper, root);
      const stack: Array<{ wrapper: Element; copy: Element }> = [];
      for (const item of part.items) {
        let depth = 0;
        while (depth < stack.length && depth < item.path.length && stack[depth]!.wrapper === item.path[depth]) depth += 1;
        stack.length = depth;
        for (let level = depth; level < item.path.length; level += 1) {
          const parent = level === 0 ? root : stack[level - 1]!.copy;
          stack.push({ wrapper: item.path[level]!, copy: copyOf(item.path[level]!, parent) });
        }
        (stack.length ? stack[stack.length - 1]!.copy : root).appendChild(item.node);
        if (item.node.nodeType === 1) {
          const element = item.node as Element;
          if (element.id) anchors.set(element.id, href);
          for (const inner of Array.from(element.querySelectorAll("[id]"))) anchors.set(inner.getAttribute("id")!, href);
        }
      }
      const parent = root;

      if (options.headingToc) {
        // The split rank and the two ranks below it.
        const top = split.splitRank ? HEADING_TAGS.indexOf(split.splitRank) : 0;
        const tocTags = HEADING_TAGS.slice(top, top + 3);
        for (const heading of Array.from(parent.querySelectorAll(tocTags.join(", ")))) {
          const title = heading.textContent?.replace(/\s+/g, " ").trim();
          if (!title) continue;
          if (!heading.id) {
            let id: string;
            do {
              generated += 1;
              id = `lyceum-h-${generated}`;
            } while (anchors.has(id) || document.getElementById(id));
            heading.setAttribute("id", id);
          }
          anchors.set(heading.id, href);
          tocItems.push({ id: "", href: `${href}#${heading.id}`, title, level: tocTags.indexOf(heading.localName) + 1 });
        }
      }

      let id = index === 0 ? chapter.id : `${chapter.id}-part${index + 1}`;
      while (index > 0 && usedIds.has(id)) id = `${id}-x`;
      usedIds.add(id);
      parts.push({
        ...chapter,
        id,
        href,
        title: index === 0 ? chapter.title : headingTitle(part.items.map((item) => item.node)) || chapter.title,
        xhtml: serializeXhtmlDocument(document),
      });
    });
    moved.set(chapter.href, anchors);
    replacements.set(chapter.href, parts);
    if (tocItems.length) headingEntries.set(chapter.href, tocItems);
    chapters.push(...parts);
  }

  if (splitChapters === 0) return { textual, splitChapters: 0, addedFiles: 0 };

  const remap = (href: string): string => {
    const hash = href.indexOf("#");
    const file = hash >= 0 ? href.slice(0, hash) : href;
    const anchor = hash >= 0 ? href.slice(hash + 1) : "";
    const anchors = moved.get(file);
    if (!anchors || !anchor) return href;
    const target = anchors.get(anchor);
    return target ? `${target}#${anchor}` : href;
  };

  // Links inside every chapter: resolve against the chapter's original
  // location (parts share its directory), remap, and write back relative.
  const originalOf = new Map<string, string>();
  for (const [href, parts] of replacements) for (const part of parts) originalOf.set(part.href, href);
  const linkPattern = /(\shref=")([^"]*)(")/g;
  const rewritten = chapters.map((chapter) => {
    const original = originalOf.get(chapter.href) ?? chapter.href;
    let changed = false;
    const xhtml = chapter.xhtml.replace(linkPattern, (whole, before: string, value: string, after: string) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return whole;
      const decoded = value.replace(/&amp;/g, "&");
      const hash = decoded.indexOf("#");
      const filePart = hash >= 0 ? decoded.slice(0, hash) : decoded;
      const anchor = hash >= 0 ? decoded.slice(hash) : "";
      const absolute = filePart ? resolveHref(original, filePart) : original;
      if (!moved.has(absolute)) return whole;
      const target = remap(`${absolute}${anchor}`);
      const targetFile = target.split("#")[0]!;
      const fragment = target.includes("#") ? target.slice(target.indexOf("#")) : "";
      const next = targetFile === chapter.href ? fragment || relativeHref(chapter.href, targetFile) : `${relativeHref(chapter.href, targetFile)}${fragment}`;
      if (next === value) return whole;
      changed = true;
      return `${before}${next.replace(/&/g, "&amp;")}${after}`;
    });
    return changed ? { ...chapter, xhtml } : chapter;
  });

  // TOC: remapped entries; chapters split with heading entries get them
  // nested below the chapter's own entry, unless the TOC already points
  // inside that chapter.
  const toc: LyceumTocItem[] = [];
  const pointsInside = (file: string) => textual.toc.filter((item) => item.href.split("#")[0] === file).length > 1;
  const emitted = new Set<string>();
  for (const item of textual.toc) {
    const file = item.href.split("#")[0]!;
    toc.push({ ...item, href: remap(item.href) });
    const extra = headingEntries.get(file);
    if (extra && !emitted.has(file) && !pointsInside(file)) {
      emitted.add(file);
      const minimum = minOf(extra.map((entry) => entry.level));
      const own = item.title.trim().toLowerCase();
      extra.forEach((entry, index) => {
        // The chapter's own title heading is the entry already written.
        if (index === 0 && entry.title.trim().toLowerCase() === own) return;
        toc.push({ ...entry, level: item.level + 1 + entry.level - minimum });
      });
    }
  }
  for (const [file, extra] of headingEntries) {
    if (emitted.has(file) || textual.toc.some((item) => item.href.split("#")[0] === file)) continue;
    const minimum = minOf(extra.map((entry) => entry.level));
    for (const entry of extra) toc.push({ ...entry, level: 1 + entry.level - minimum });
  }
  toc.forEach((item, index) => {
    item.id = item.id || `toc-split-${String(index + 1).padStart(4, "0")}`;
  });

  const spine = textual.spine.flatMap((item) => {
    const parts = replacements.get(item.href);
    if (!parts) return [item];
    return parts.map((part) => ({ ...item, id: part.id, href: part.href, title: part.title }));
  });

  const pageMap = textual.pageMap
    ? {
      ...textual.pageMap,
      pages: textual.pageMap.pages.map((page) => {
        const anchors = moved.get(page.href);
        const target = anchors?.get(page.anchorId);
        return target ? { ...page, href: target } : page;
      }),
    }
    : undefined;

  return {
    textual: { ...textual, chapters: rewritten, toc, spine, ...(pageMap ? { pageMap } : {}) },
    splitChapters,
    addedFiles,
  };
}
