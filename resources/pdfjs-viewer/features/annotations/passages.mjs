// Highlights of books set as pages. Their pages change with the look, so a
// passage is kept as its words and the line where it begins, and its boxes are
// found again in the text of whichever pages are drawn.
import {
  CMD_LOCATE_PASSAGES,
  EVT_PASSAGES_LOCATED,
  continuePassage,
  findPassage,
  pageLetters,
} from "../../lyceum-core.mjs";

/** A passage may go on through this many pages. */
const MAX_PAGES = 4;
/** By text layer, which PDF.js makes anew with each page it draws. */
const layerCache = new WeakMap();
const passageCache = new Map();

function lettersOf(text) {
  let letters = passageCache.get(text);
  if (letters === undefined) {
    if (passageCache.size > 2000) passageCache.clear();
    passageCache.set(text, letters = pageLetters(text).text);
  }
  return letters;
}

/** The letters of a drawn page and the text node each one is in. */
function readPage(page) {
  const pageElement = document.querySelector(`.page[data-page-number="${page}"]`);
  const layer = pageElement?.querySelector(".textLayer");
  if (!layer?.querySelector(".endOfContent")) return null;
  const scale = globalThis.PDFViewerApplication?.pdfViewer?.getPageView(page - 1)?.viewport?.scale || 1;
  return Object.assign(readLayer(layer, pageElement), { scale });
}

function readLayer(layer, pageElement) {
  const cached = layerCache.get(layer);
  if (cached) return cached;
  const nodes = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue.trim()) nodes.push(node);
  }
  // The page number at the foot is not part of the text.
  if (nodes.length > 1 && /^\s*\d+\s*$/.test(nodes.at(-1).nodeValue)) nodes.pop();
  let text = "";
  const starts = [];
  const offsets = [];
  for (const node of nodes) {
    const letters = pageLetters(node.nodeValue);
    starts.push(text.length);
    text += letters.text;
    offsets.push(letters.offsets);
  }
  const entry = { pageElement, text, nodes, starts, offsets, found: new Map(), scale: 1 };
  layerCache.set(layer, entry);
  return entry;
}

/** One box for each line of the letters [start, end), as fractions of the page. */
function boxes(entry, page, { start, end }) {
  const bounds = entry.pageElement.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return [];
  const lines = [];
  for (let index = 0; index < entry.nodes.length; index += 1) {
    const from = entry.starts[index];
    const to = from + entry.offsets[index].length;
    if (to <= start || from >= end) continue;
    const node = entry.nodes[index];
    const [first, last] = [Math.max(start, from) - from, Math.min(end, to) - from - 1];
    const range = document.createRange();
    range.setStart(node, entry.offsets[index][first]);
    range.setEnd(node, Math.min(node.length, entry.offsets[index][last] + 1));
    const across = range.getBoundingClientRect();
    // Lines are as tall as their letters, not as the fallback font of the layer.
    const down = node.parentElement.getBoundingClientRect();
    if (!across.width) continue;
    const box = { left: across.left, right: across.right, top: down.top, bottom: down.bottom };
    const line = lines.at(-1);
    const height = box.bottom - box.top;
    if (line && Math.abs((line.top + line.bottom) / 2 - (box.top + box.bottom) / 2) < height / 2 && box.left - line.right < height * 2) {
      line.right = Math.max(line.right, box.right);
      line.left = Math.min(line.left, box.left);
      line.top = Math.min(line.top, box.top);
      line.bottom = Math.max(line.bottom, box.bottom);
    } else {
      lines.push(box);
    }
  }
  return lines.map(({ left, right, top, bottom }) => ({
    page,
    left: (left - bounds.left) / bounds.width,
    top: (top - bounds.top) / bounds.height,
    width: (right - left) / bounds.width,
    height: (bottom - top) / bounds.height,
  }));
}

/** Boxes of a passage in the pages that are drawn now, or in those of `pageAt`. */
export function findPassageRects({ id, find }, pageAt = readPage) {
  const passage = lettersOf(find.text);
  if (!passage) return [];
  const first = pageAt(find.page);
  const rects = [];
  let until = 0;
  if (first) {
    const key = `${id}:${find.top}`;
    let found = first.found.get(key);
    if (!found) {
      const height = first.pageElement.offsetHeight || 1;
      const expected = (find.top * first.scale + first.pageElement.clientTop) / height;
      const options = findPassage(first.text, passage).map(match => ({ match, rects: boxes(first, find.page, match) }));
      const distance = option => Math.abs((option.rects[0]?.top ?? 1) - expected);
      options.sort((a, b) => distance(a) - distance(b));
      found = { rects: options[0]?.rects ?? [], until: options[0]?.match.until ?? 0 };
      first.found.set(key, found);
    }
    rects.push(...found.rects);
    until = found.until;
  }
  for (let page = find.page + 1; until > 0 && until < passage.length && page < find.page + MAX_PAGES; page += 1) {
    const next = pageAt(page);
    const match = next && continuePassage(next.text, passage, until);
    if (!match) break;
    rects.push(...boxes(next, page, match));
    until = match.until;
  }
  return rects;
}

/** The text of a page laid out off screen, without a border: boxes in it are exact. */
export async function layPage(pdfDocument, number, scale = 1.5) {
  const page = await pdfDocument.getPage(number);
  const viewport = page.getViewport({ scale });
  const pageElement = document.createElement("div");
  // Fixed: a page taller than the window would give the viewer a scrollbar, and shake it.
  pageElement.style.cssText = `position:fixed;left:0;top:0;width:${viewport.width}px;height:${viewport.height}px;visibility:hidden;pointer-events:none;contain:strict;--scale-factor:${scale}`;
  const layer = document.createElement("div");
  layer.className = "textLayer";
  pageElement.append(layer);
  document.body.append(pageElement);
  const { TextLayer } = globalThis.pdfjsLib;
  await new TextLayer({ textContentSource: await page.getTextContent(), container: layer, viewport }).render();
  return Object.assign(readLayer(layer, pageElement), { scale, remove: () => pageElement.remove() });
}

/**
 * Passages marked in the EPUB reader are known only by their words: all the
 * pages are read once, one at a time, and the host keeps the places found.
 */
export function installPassageSearch({ bus, app }) {
  bus.onCommand(CMD_LOCATE_PASSAGES, async data => {
    const wanted = (Array.isArray(data.passages) ? data.passages : [])
      .map(({ id, text, near }) => ({ id, near: Number(near) || 0, letters: pageLetters(String(text)).text, best: null }))
      .filter(({ letters }) => letters.length > 0);
    const { pdfDocument } = app;
    if (!pdfDocument || wanted.length === 0) return;
    try {
      for (let number = 1; number <= pdfDocument.numPages; number += 1) {
        const page = await pdfDocument.getPage(number);
        const { items } = await page.getTextContent();
        if (app.pdfDocument !== pdfDocument) return;
        const lines = items.filter(item => item.str?.trim());
        if (lines.length > 1 && /^\s*\d+\s*$/.test(lines.at(-1).str)) lines.pop();
        const starts = [];
        let text = "";
        for (const line of lines) {
          starts.push(text.length);
          text += pageLetters(line.str).text;
        }
        for (const passage of wanted) {
          for (const { start } of findPassage(text, passage.letters)) {
            const distance = Math.abs(number / pdfDocument.numPages - passage.near);
            if (passage.best && passage.best.distance <= distance) continue;
            const line = lines[Math.max(0, starts.findLastIndex(from => from <= start))];
            const height = page.view[3] - page.view[1];
            passage.best = { distance, page: number, top: Math.max(0, height - line.transform[5] - (line.height || 10) / 2) };
          }
        }
        if (!app.pdfViewer.getCachedPageViews?.().has(app.pdfViewer.getPageView(number - 1))) page.cleanup();
      }
    } catch (error) {
      console.warn("[lyceum-pages] the passages were not all looked for:", error);
      return;
    }
    bus.emit(EVT_PASSAGES_LOCATED, {
      url: String(data.url ?? ""),
      found: wanted.filter(({ best }) => best).map(({ id, best }) => ({ id, page: best.page, top: best.top })),
    });
  });
}
