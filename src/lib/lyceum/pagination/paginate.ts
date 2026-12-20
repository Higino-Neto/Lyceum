import { parseXmlDocument, serializeXhtmlDocument } from "../dom/sharedDom";
import { XmlStreamUnsupported, escapeAttribute, escapeText, rewriteXml, type StreamElement } from "../dom/xmlStream";
import type {
  LyceumConversionOptions,
  LyceumPageMap,
  LyceumPageTarget,
  LyceumTextualChapter,
  LyceumTextualContent,
} from "../schema/types";
import {
  DEFAULT_CHARS_PER_PAGE,
  EPUB_NS,
  PAGE_ANCHOR_PREFIX,
  XHTML_NS,
  pageAnchorId,
} from "./pageAnchors";

export interface PaginateOptions {
  mode: "target-count" | "estimate";
  /** Required for "target-count". */
  printPageCount?: number;
  /** Used by "estimate". Defaults to {@link DEFAULT_CHARS_PER_PAGE}. */
  charsPerPage?: number;
}

const SKIPPED_TEXT_PARENTS = new Set(["script", "style", "head", "title"]);
const MAX_PAGES = 65535; // APNX stores the page count as u16.

/** Text layout of a chapter; its DOM is dropped once measured. */
interface ParsedChapter {
  chapter: LyceumTextualChapter;
  parsable: boolean;
  /** Visible character count per text node (whitespace runs count as one). */
  nodeLengths: number[];
  start: number;
  length: number;
}

function isWhitespace(char: string): boolean {
  const code = char.charCodeAt(0);
  if (code < 0x80) return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  return code < 0x3001 ? /\s/.test(char) : code === 0xfeff;
}

/** Visible length: every non-space character plus one per whitespace run. */
export function visibleLength(text: string): number {
  let count = 0;
  let inSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const space = code < 0x80 ? code === 0x20 || (code >= 0x09 && code <= 0x0d) : isWhitespace(text[index]!);
    if (!space || !inSpace) count += 1;
    inSpace = space;
    // A surrogate pair is one character.
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const low = text.charCodeAt(index + 1);
      if (low >= 0xdc00 && low <= 0xdfff) index += 1;
    }
  }
  return count;
}

/**
 * Raw UTF-16 offset in `text` where the visible character number `target`
 * begins, snapped forward to the start of the next word so a page never starts
 * mid-word.
 */
function rawOffsetForVisible(text: string, target: number): number {
  let count = 0;
  let inSpace = false;
  let offset = 0;
  for (; offset < text.length && count < target; offset += 1) {
    const char = text[offset];
    if (isWhitespace(char)) {
      if (!inSpace) count += 1;
      inSpace = true;
    } else {
      count += 1;
      inSpace = false;
    }
  }
  if (offset === 0) return 0;
  // Mid-word: advance to the end of the word, then past the whitespace run.
  while (offset < text.length && !isWhitespace(text[offset]) && !isWhitespace(text[offset - 1])) offset += 1;
  while (offset < text.length && isWhitespace(text[offset])) offset += 1;
  return offset;
}

function collectTextNodes(document: Document): Text[] {
  const body = document.body || document.getElementsByTagName("body")[0];
  if (!body) return [];
  const walker = document.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement?.localName.toLowerCase();
    if (parent && SKIPPED_TEXT_PARENTS.has(parent)) continue;
    if (!node.nodeValue || !node.nodeValue.length) continue;
    nodes.push(node as Text);
  }
  return nodes;
}

function removeGeneratedAnchors(document: Document) {
  for (const element of Array.from(document.querySelectorAll(`[id^="${PAGE_ANCHOR_PREFIX}"]`))) {
    if (!element.textContent) element.remove();
  }
}

function parseForPagination(xhtml: string): { document: Document; textNodes: Text[] } | null {
  let document: Document;
  try {
    document = parseXmlDocument(xhtml);
  } catch {
    return null;
  }
  removeGeneratedAnchors(document);
  return { document, textNodes: collectTextNodes(document) };
}

/**
 * Streams a chapter, calling `visit` for each text node pages may start in.
 * Null when it needs the DOM: markers of an earlier run to remove, or markup
 * streaming does not support.
 */
function streamTextNodes(xhtml: string, visit: (text: string, parent: StreamElement) => string | void): string | null {
  if (xhtml.includes(PAGE_ANCHOR_PREFIX)) return null;
  let inBody = false;
  let bodySeen = false;
  try {
    return rewriteXml(xhtml, {
      open: (element, depth) => {
        if (depth === 0 && !element.getAttribute("xmlns:epub")) element.declareNamespace("epub", EPUB_NS);
        if (depth === 1 && element.localName === "body" && !bodySeen) inBody = bodySeen = true;
      },
      closing: (_element, depth) => {
        if (depth === 1) inBody = false;
      },
      text: (text, parent, cdata) => (
        !inBody || cdata || SKIPPED_TEXT_PARENTS.has(parent.localName.toLowerCase()) ? undefined : visit(text, parent)
      ),
    }).xml;
  } catch {
    return null;
  }
}

interface PlacedMarker {
  local: number;
  label: string;
}

/** A text node as markup, with the page markers inside it. */
function textWithMarkers(text: string, markers: PlacedMarker[], parent: StreamElement) {
  if (parent.namespaceURI !== XHTML_NS) throw new XmlStreamUnsupported("page marker outside XHTML");
  let output = "";
  let cursor = 0;
  for (const { local, label } of markers) {
    const offset = Math.max(cursor, Math.min(rawOffsetForVisible(text, local), text.length));
    const name = escapeAttribute(label);
    output += `${escapeText(text.slice(cursor, offset))}<span id="${escapeAttribute(pageAnchorId(label))}" epub:type="pagebreak" role="doc-pagebreak" aria-label="${name}" title="${name}"></span>`;
    cursor = offset;
  }
  return output + escapeText(text.slice(cursor));
}

/** Inserts the markers of a chapter by streaming; null when it needs the DOM. */
function insertMarkers(xhtml: string, byNode: Map<number, PlacedMarker[]>) {
  let nodeIndex = -1;
  const xml = streamTextNodes(xhtml, (text, parent) => {
    nodeIndex += 1;
    const markers = byNode.get(nodeIndex);
    return markers && textWithMarkers(text, markers, parent);
  });
  return xml === null ? null : `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n${xml}`;
}

function measureChapter(chapter: LyceumTextualChapter, start: number): ParsedChapter {
  const streamed: number[] = [];
  let total = 0;
  if (streamTextNodes(chapter.xhtml, (text) => {
    const length = visibleLength(text);
    streamed.push(length);
    total += length;
  }) !== null) return { chapter, parsable: true, nodeLengths: streamed, start, length: total };
  const parsed = parseForPagination(chapter.xhtml);
  if (!parsed) return { chapter, parsable: false, nodeLengths: [], start, length: 0 };
  const nodeLengths = parsed.textNodes.map((node) => visibleLength(node.nodeValue || ""));
  const length = nodeLengths.reduce((sum, value) => sum + value, 0);
  return { chapter, parsable: true, nodeLengths, start, length };
}

function createAnchor(document: Document, label: string): Element {
  const span = document.createElementNS(XHTML_NS, "span");
  span.setAttribute("id", pageAnchorId(label));
  span.setAttributeNS(EPUB_NS, "epub:type", "pagebreak");
  span.setAttribute("role", "doc-pagebreak");
  span.setAttribute("aria-label", label);
  span.setAttribute("title", label);
  return span;
}

function serialize(document: Document): string {
  const root = document.documentElement;
  if (!root.getAttribute("xmlns:epub")) {
    root.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:epub", EPUB_NS);
  }
  return serializeXhtmlDocument(document);
}

/** Visible-character offsets (in book space) where each page starts. */
export function computePageStarts(totalLength: number, options: PaginateOptions): number[] {
  if (totalLength <= 0) return [];
  let count: number;
  if (options.mode === "target-count") {
    count = Math.floor(options.printPageCount || 0);
    if (count <= 0) return [];
  } else {
    const perPage = Math.max(200, Math.floor(options.charsPerPage || DEFAULT_CHARS_PER_PAGE));
    count = Math.max(1, Math.ceil(totalLength / perPage));
  }
  count = Math.min(count, MAX_PAGES);
  // Page k (0-based) starts at floor(k * L / N): always increasing for N <= L
  // and never stuck at zero, unlike a fixed integer chars-per-page step.
  return Array.from({ length: count }, (_, index) => Math.floor((index * totalLength) / count));
}

/**
 * Inserts page-start markers into the chapters and returns the updated content
 * with a page map. Existing generated markers are replaced, so it is safe to
 * run more than once. Returns the input untouched when there is no text.
 */
export function paginateTextual(textual: LyceumTextualContent, options: PaginateOptions): LyceumTextualContent {
  // Two passes keep one chapter DOM alive at a time: measure every chapter,
  // then re-parse only the chapters that receive markers.
  let cursor = 0;
  const parsed = textual.chapters.map((chapter) => {
    const result = measureChapter(chapter, cursor);
    cursor += result.length;
    return result;
  });
  const starts = computePageStarts(cursor, options);
  if (starts.length === 0) return textual;

  const pages: LyceumPageTarget[] = [];
  // Group insertions per text node so they can be applied back-to-front.
  const insertions = new Map<ParsedChapter, Map<number, PlacedMarker[]>>();
  const lastWithText = [...parsed].reverse().find((item) => item.parsable && item.length > 0);
  let chapterIndex = 0;

  starts.forEach((start, index) => {
    const label = String(index + 1);
    // Starts increase, so the chapter search only moves forward.
    while (chapterIndex < parsed.length && !(parsed[chapterIndex]!.parsable && start >= parsed[chapterIndex]!.start && start < parsed[chapterIndex]!.start + parsed[chapterIndex]!.length)) {
      if (parsed[chapterIndex]!.start > start) break;
      chapterIndex += 1;
    }
    const found = parsed[chapterIndex];
    const chapter = found && found.parsable && start >= found.start && start < found.start + found.length ? found : lastWithText;
    if (!chapter) return;

    let local = Math.max(0, start - chapter.start);
    let nodeIndex = 0;
    while (nodeIndex < chapter.nodeLengths.length - 1 && local >= chapter.nodeLengths[nodeIndex]!) {
      local -= chapter.nodeLengths[nodeIndex]!;
      nodeIndex += 1;
    }
    const byNode = insertions.get(chapter) || new Map();
    const list = byNode.get(nodeIndex) || [];
    list.push({ local, label });
    byNode.set(nodeIndex, list);
    insertions.set(chapter, byNode);
    pages.push({ label, href: chapter.chapter.href, anchorId: pageAnchorId(label) });
  });

  const updated = new Map<LyceumTextualChapter, string>();
  for (const [chapter, byNode] of insertions) {
    const streamed = insertMarkers(chapter.chapter.xhtml, byNode);
    if (streamed !== null) {
      updated.set(chapter.chapter, streamed);
      continue;
    }
    const reparsed = parseForPagination(chapter.chapter.xhtml);
    if (!reparsed) continue;
    const { document, textNodes } = reparsed;
    for (const [nodeIndex, list] of byNode) {
      const node = textNodes[nodeIndex];
      if (!node) continue;
      const text = node.nodeValue || "";
      const placed = list.map(({ local, label }: { local: number; label: string }) => ({ offset: rawOffsetForVisible(text, local), label }));
      // Back-to-front keeps earlier offsets valid after each split.
      const ordered = placed.sort((a: { offset: number }, b: { offset: number }) => b.offset - a.offset);
      for (const { offset, label } of ordered) {
        const anchor = createAnchor(document, label);
        const length = node.nodeValue?.length || 0;
        if (offset <= 0) node.parentNode?.insertBefore(anchor, node);
        else if (offset >= length) node.parentNode?.insertBefore(anchor, node.nextSibling);
        else node.parentNode?.insertBefore(anchor, node.splitText(offset));
      }
    }
    updated.set(chapter.chapter, serialize(document));
  }

  const pageMap: LyceumPageMap = {
    source: options.mode,
    pages,
    ...(options.mode === "target-count" && options.printPageCount ? { printPageCount: Math.floor(options.printPageCount) } : {}),
  };

  return {
    ...textual,
    chapters: textual.chapters.map((chapter) => (
      updated.has(chapter) ? { ...chapter, xhtml: updated.get(chapter)! } : chapter
    )),
    pageMap,
  };
}

/**
 * Decides which page map an export should carry, following the "auto"
 * priority: publisher/PDF pages > print page count > estimate.
 */
export function resolvePageMap(
  textual: LyceumTextualContent,
  options: Pick<LyceumConversionOptions, "pageNumbers" | "printPageCount" | "charsPerPage"> = {},
): LyceumTextualContent {
  const mode = options.pageNumbers || "auto";
  if (mode === "off") {
    if (!textual.pageMap) return textual;
    const rest = { ...textual };
    delete rest.pageMap;
    return rest;
  }

  // Comics have no text to spread other page counts over.
  if (textual.pageMap?.source === "images") return textual;

  const realPages = textual.pageMap && (textual.pageMap.source === "publisher" || textual.pageMap.source === "pdf");
  if (mode === "auto" && realPages) return textual;

  const printPageCount = options.printPageCount && options.printPageCount > 0 ? options.printPageCount : undefined;
  if ((mode === "target-count" || mode === "auto") && printPageCount) {
    return paginateTextual(textual, { mode: "target-count", printPageCount });
  }
  if (mode === "auto" && textual.pageMap) return textual;
  return paginateTextual(textual, { mode: "estimate", charsPerPage: options.charsPerPage });
}
