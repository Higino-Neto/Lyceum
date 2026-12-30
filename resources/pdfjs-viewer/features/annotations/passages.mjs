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

const LETTER = /[\p{L}\p{N}]/u;

/**
 * Whether the words of a passage are at a match, all of them: without spaces,
 * "in" is also inside "being". `at` gives the text a letter of the page is in,
 * and where in it.
 */
export function isWhole({ start, end, until }, passage, at) {
  const [first, last] = [at(start), at(end - 1)];
  return until === passage.length
    && !(first && LETTER.test(first.text[first.index - 1] ?? ""))
    && !(last && LETTER.test(last.text[last.index + 1] ?? ""));
}

/** The places with whole words, or all when none has them. */
const wholeFirst = places => {
  const whole = places.filter(place => place.whole);
  return whole.length > 0 ? whole : places;
};

/** What `isWhole` asks for, for the pieces of text of a page. */
export function letterFinder(starts, offsets, textOf) {
  return letter => {
    const piece = starts.findLastIndex(from => from <= letter);
    const index = offsets[piece]?.[letter - starts[piece]];
    return index === undefined ? null : { text: textOf(piece), index };
  };
}

/**
 * Which of its places in the book each passage is at. How far in the book it
 * was said to be may be of another edition: the passages with one place only
 * tell how far that is in these pages.
 */
export function choosePlaces(found) {
  const passages = found.map(({ near, places }) => ({ near, places: wholeFirst(places) }));
  const pins = passages.filter(({ places }) => places.length === 1).map(({ near, places }) => [near, places[0].at]).sort((a, b) => a[0] - b[0]);
  const expected = near => {
    const after = pins.findIndex(([from]) => from >= near);
    const [x0, y0] = after === 0 ? [0, 0] : pins.at(after - 1) ?? [0, 0];
    const [x1, y1] = after < 0 ? [1, Math.max(y0, 1)] : pins[after];
    // Past the last one known, at the pace there was until it.
    if (after < 0 && pins.length > 0) return x0 > 0 ? near * y0 / x0 : near;
    return x1 > x0 ? y0 + (y1 - y0) * (near - x0) / (x1 - x0) : y1;
  };
  return passages.map(({ near, places }) => {
    const wanted = pins.length > 0 ? expected(near) : near;
    return places.reduce((best, place) => !best || Math.abs(place.at - wanted) < Math.abs(best.at - wanted) ? place : best, null);
  });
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
      const at = letterFinder(first.starts, first.offsets, index => first.nodes[index].nodeValue);
      const options = wholeFirst(findPassage(first.text, passage).map(match => ({ match, whole: isWhole(match, passage, at) })))
        .map(({ match }) => ({ match, rects: boxes(first, find.page, match) }));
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
      .map(({ id, text, near }) => ({ id, near: Number(near) || 0, letters: pageLetters(String(text)).text, places: [] }))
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
        const offsets = [];
        let text = "";
        for (const line of lines) {
          const letters = pageLetters(line.str);
          starts.push(text.length);
          offsets.push(letters.offsets);
          text += letters.text;
        }
        const at = letterFinder(starts, offsets, index => lines[index].str);
        const height = page.view[3] - page.view[1];
        for (const passage of wanted) {
          for (const match of findPassage(text, passage.letters)) {
            const line = lines[Math.max(0, starts.findLastIndex(from => from <= match.start))];
            passage.places.push({ whole: isWhole(match, passage.letters, at), at: number / pdfDocument.numPages, page: number, top: Math.max(0, height - line.transform[5] - (line.height || 10) / 2) });
          }
        }
        if (!app.pdfViewer.getCachedPageViews?.().has(app.pdfViewer.getPageView(number - 1))) page.cleanup();
      }
    } catch (error) {
      console.warn("[lyceum-pages] the passages were not all looked for:", error);
      return;
    }
    const chosen = choosePlaces(wanted);
    bus.emit(EVT_PASSAGES_LOCATED, {
      url: String(data.url ?? ""),
      found: wanted.flatMap(({ id }, index) => chosen[index] ? [{ id, page: chosen[index].page, top: chosen[index].top }] : []),
    });
  });
}
