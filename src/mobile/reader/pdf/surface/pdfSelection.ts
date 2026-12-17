import {
  buildSelectionBoxes,
  buildTextLayerModel,
  findWordBounds,
  type SelectionRect,
  type TextItem,
  type TextLayerModel,
  type TextLine,
} from "../../../../core/pdf-reader-core";
import type { PdfSurface } from "./PdfSurface";

/**
 * Text selection on the phone's PDF pages, with the same geometry as the
 * desktop (src/core/selection). The system selection is off: it fights with
 * the surface's own gestures and cannot follow a page that is moved by a
 * transform.
 *
 * Long press selects a word and dragging on extends it word by word; the two
 * handles adjust it letter by letter. The selection is kept as text offsets
 * and drawn inside the page's layer, so zoom, pan and turning the phone never
 * move it off the text.
 */
export interface PdfSelection {
  page: number;
  text: string;
  /** Fractions of the page as it is shown (see `rotation`). */
  rects: Array<{ x: number; y: number; width: number; height: number }>;
  rotation: number;
}

interface Run { node: Text; band: { top: number; bottom: number } }
interface PageModel extends TextLayerModel { runs: Run[]; text: string; breaks: number[] }
interface Range_ { page: number; start: number; end: number }

const LONG_PRESS_MS = 420;
const SLOP = 10;
const COLUMN_SLACK = 24;

/** Text of a selection: lines are joined with a space and hyphenated words are closed up. */
export function selectedText(text: string, breaks: number[], start: number, end: number) {
  let result = "";
  let cursor = start;
  for (const at of [...breaks.filter((value) => value > start && value < end), end]) {
    const part = text.slice(cursor, at);
    cursor = at;
    if (!result) result = part;
    else if (/\p{L}[-\u00ad]$/u.test(result) && /^\p{Ll}/u.test(part)) result = result.slice(0, -1) + part;
    else result += (/\s$/.test(result) || /^\s/.test(part) ? "" : " ") + part;
  }
  return result.replace(/\s+/g, " ").trim();
}

/** The line a finger means: the nearest one in the column under it. */
export function nearestLine(lines: TextLine[], x: number, y: number): TextLine | null {
  const column = lines.filter((line) => x >= line.left - COLUMN_SLACK && x <= line.right + COLUMN_SLACK);
  let best: TextLine | null = null;
  let distance = Infinity;
  for (const line of column.length ? column : lines) {
    const gap = y < line.top ? line.top - y : y > line.bottom ? y - line.bottom : 0;
    if (gap < distance) { distance = gap; best = line; }
  }
  return best;
}

export class PdfTextSelection {
  private readonly models = new WeakMap<Element, PageModel>();
  private range: Range_ | null = null;
  private press: { id: number; x: number; y: number; timer: number } | null = null;
  /** The word the long press started on; dragging never shrinks past it. */
  private word: (Range_ & { id: number }) | null = null;
  private endedAt = 0;

  constructor(
    private readonly viewport: HTMLElement,
    private readonly surface: () => PdfSurface | null,
    private readonly onChange: (selection: PdfSelection | null) => void,
  ) {
    viewport.addEventListener("pointerdown", this.onDown);
    viewport.addEventListener("pointermove", this.onMove);
    viewport.addEventListener("pointerup", this.onUp);
    viewport.addEventListener("pointercancel", this.onUp);
    viewport.addEventListener("contextmenu", this.onContextMenu);
  }

  get active() { return this.range !== null; }
  /** The click that follows the end of a selection gesture is not a tap. */
  get justEnded() { return performance.now() - this.endedAt < 350; }

  clear() {
    if (!this.range) return;
    this.range = null;
    this.viewport.querySelectorAll(".lyceum-pdf-selection").forEach((element) => element.remove());
    this.onChange(null);
  }

  /** A page's text was built again (it came back on screen): the selection is drawn on it again. */
  pageBuilt(page: number) {
    if (this.range?.page === page) this.draw();
  }

  destroy() {
    this.cancelPress();
    this.viewport.removeEventListener("pointerdown", this.onDown);
    this.viewport.removeEventListener("pointermove", this.onMove);
    this.viewport.removeEventListener("pointerup", this.onUp);
    this.viewport.removeEventListener("pointercancel", this.onUp);
    this.viewport.removeEventListener("contextmenu", this.onContextMenu);
  }

  // ----------------------------------------------------------------- gestures

  private readonly onContextMenu = (event: Event) => event.preventDefault();

  private readonly onDown = (event: PointerEvent) => {
    if (this.press || !event.isPrimary) { this.cancelPress(); return; }
    const { pointerId: id, clientX: x, clientY: y } = event;
    this.press = { id, x, y, timer: window.setTimeout(() => this.longPress(id, x, y), LONG_PRESS_MS) };
  };

  private readonly onMove = (event: PointerEvent) => {
    if (this.press?.id === event.pointerId && Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > SLOP) this.cancelPress();
    const word = this.word;
    if (!word || word.id !== event.pointerId) return;
    const offset = this.offsetAt(word.page, event.clientX, event.clientY);
    const model = this.model(word.page);
    if (offset === null || !model) return;
    const other = wordAt(model, offset) ?? { start: offset, end: offset };
    this.select({ page: word.page, start: Math.min(word.start, other.start), end: Math.max(word.end, other.end) });
  };

  private readonly onUp = (event: PointerEvent) => {
    if (this.press?.id === event.pointerId) this.cancelPress();
    if (this.word?.id === event.pointerId) {
      this.word = null;
      this.endedAt = performance.now();
    }
  };

  private cancelPress() {
    if (this.press) window.clearTimeout(this.press.timer);
    this.press = null;
  }

  private longPress(id: number, x: number, y: number) {
    this.press = null;
    const page = this.pageAt(x, y);
    const model = page ? this.model(page) : null;
    if (!page || !model) return;
    const line = nearestLine(model.lines, ...this.local(page, x, y));
    const [localX, localY] = this.local(page, x, y);
    const height = line ? line.bottom - line.top : 0;
    if (!line || localY < line.top - height || localY > line.bottom + height || localX < line.left - COLUMN_SLACK || localX > line.right + COLUMN_SLACK) return;
    const offset = this.offsetAt(page, x, y);
    const word = offset === null ? null : wordAt(model, offset);
    if (!word) return;
    this.surface()?.cancelGesture();
    this.word = { id, page, ...word };
    this.select({ page, ...word });
    navigator.vibrate?.(12);
  }

  private grabHandle(side: "start" | "end", event: PointerEvent) {
    const range = this.range;
    if (!range) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    const box = handle.getBoundingClientRect();
    // The finger sits below the text; aim at the end of the line it points to.
    const dx = box.left + box.width / 2 - event.clientX;
    const dy = box.top - 6 - event.clientY;
    const fixed = side === "start" ? range.end : range.start;
    const move = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      next.stopPropagation();
      const offset = this.offsetAt(range.page, next.clientX + dx, next.clientY + dy);
      if (offset === null || offset === fixed) return;
      this.select({ page: range.page, start: Math.min(fixed, offset), end: Math.max(fixed, offset) });
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      this.endedAt = performance.now();
    };
    // On the window: the handle element is replaced while it is dragged.
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
  }

  // ------------------------------------------------------------- text position

  private layers(page: number) {
    return this.surface()?.pageElement(page)?.querySelector<HTMLElement>(".lyceum-pdf-layers") ?? null;
  }

  private pageAt(x: number, y: number) {
    for (const page of this.surface()?.mountedPages() ?? []) {
      const rect = this.surface()?.pageElement(page)?.getBoundingClientRect();
      if (rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return page;
    }
    return null;
  }

  /** Screen point in the layer's own pixels (before the page's zoom). */
  private local(page: number, x: number, y: number): [number, number] {
    const layers = this.layers(page);
    if (!layers) return [0, 0];
    const rect = layers.getBoundingClientRect();
    const scale = rect.width / layers.offsetWidth || 1;
    return [(x - rect.left) / scale, (y - rect.top) / scale];
  }

  private model(page: number): PageModel | null {
    const layers = this.layers(page);
    const textLayer = layers?.querySelector(".textLayer");
    if (!layers || !textLayer) return null;
    const cached = this.models.get(textLayer);
    // Search marks replace the text nodes of a run.
    if (cached?.runs.every((run) => run.node.isConnected)) return cached;

    const origin = layers.getBoundingClientRect();
    const scale = origin.width / layers.offsetWidth || 1;
    const range = document.createRange();
    const runs: Run[] = [];
    const seeds: Array<{ key: string; text: string; rects: TextItem["rects"] }> = [];
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const span = node.parentElement?.closest<HTMLElement>(".textLayer > span, .markedContent > span");
      if (!span || !node.data) continue;
      range.selectNodeContents(node);
      const glyphs = range.getBoundingClientRect();
      const box = span.getBoundingClientRect();
      const band = { top: (box.top - origin.top) / scale, bottom: (box.bottom - origin.top) / scale };
      const left = (glyphs.left - origin.left) / scale;
      const right = (glyphs.right - origin.left) / scale;
      if (right - left < 0.2 || band.bottom - band.top < 0.5) continue;
      seeds.push({ key: String(runs.length), text: node.data, rects: [{ left, right, ...band, width: right - left, height: band.bottom - band.top }] });
      runs.push({ node, band });
    }
    if (!seeds.length) return null;
    const base = buildTextLayerModel(seeds, `${page}`);
    const breaks = base.items.filter((item, index) => index > 0 && base.items[index - 1]!.lineIndex !== item.lineIndex).map((item) => item.start);
    const model: PageModel = { ...base, runs, breaks, text: base.items.map((item) => item.text).join("") };
    this.models.set(textLayer, model);
    return model;
  }

  private offsetAt(page: number, clientX: number, clientY: number): number | null {
    const model = this.model(page);
    if (!model) return null;
    const [x, y] = this.local(page, clientX, clientY);
    const line = nearestLine(model.lines, x, y);
    if (!line) return null;
    let best: TextItem | null = null;
    let distance = Infinity;
    for (const item of line.items) {
      const rect = item.rects[0]!;
      const gap = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
      if (gap < distance) { distance = gap; best = item; }
    }
    if (!best) return null;
    return best.start + this.charIndex(model.runs[Number(best.key)]!.node, clientX);
  }

  /** Character boundary nearest to a screen x, by the real glyph positions. */
  private charIndex(node: Text, clientX: number) {
    const range = document.createRange();
    const center = (index: number) => {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = range.getBoundingClientRect();
      return (rect.left + rect.right) / 2;
    };
    const rtl = node.length > 1 && center(0) > center(node.length - 1);
    let low = 0;
    let high = node.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rtl ? clientX < center(middle) : clientX > center(middle)) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // ------------------------------------------------------------------ drawing

  private select(range: Range_) {
    if (range.end <= range.start) return;
    if (this.range && this.range.page === range.page && this.range.start === range.start && this.range.end === range.end) return;
    this.range = range;
    this.draw();
  }

  private draw() {
    const range = this.range;
    const layers = range ? this.layers(range.page) : null;
    const model = range ? this.model(range.page) : null;
    this.viewport.querySelectorAll(".lyceum-pdf-selection").forEach((element) => element.remove());
    if (!range || !layers || !model) return;

    const origin = layers.getBoundingClientRect();
    const scale = origin.width / layers.offsetWidth || 1;
    const measure = document.createRange();
    const rects: SelectionRect[] = [];
    for (const item of model.items) {
      const from = Math.max(range.start, item.start);
      const to = Math.min(range.end, item.end);
      if (to <= from) continue;
      const run = model.runs[Number(item.key)]!;
      measure.setStart(run.node, from - item.start);
      measure.setEnd(run.node, to - item.start);
      const box = measure.getBoundingClientRect();
      rects.push({ left: (box.left - origin.left) / scale, right: (box.right - origin.left) / scale, ...run.band, whitespace: !item.text.slice(from - item.start, to - item.start).trim() });
    }
    const width = layers.offsetWidth;
    const height = layers.offsetHeight;
    const boxes = buildSelectionBoxes(rects, { clip: { left: 0, top: 0, right: width, bottom: height } });
    if (!boxes.length) return;

    const host = document.createElement("div");
    host.className = "lyceum-pdf-selection";
    for (const box of boxes) {
      const element = document.createElement("span");
      const corner = (exposed: boolean) => (exposed ? "3px" : "0");
      Object.assign(element.style, {
        left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
        borderRadius: `${corner(box.corners.tl)} ${corner(box.corners.tr)} ${corner(box.corners.br)} ${corner(box.corners.bl)}`,
      });
      host.appendChild(element);
    }
    const edge = (side: "start" | "end", x: number, y: number) => {
      const handle = document.createElement("i");
      handle.dataset.side = side;
      handle.style.left = `${x}px`;
      handle.style.top = `${y}px`;
      handle.addEventListener("pointerdown", (event) => this.grabHandle(side, event));
      handle.addEventListener("click", (event) => event.stopPropagation());
      host.appendChild(handle);
    };
    const first = rects[0]!;
    const last = rects[rects.length - 1]!;
    edge("start", first.left, first.bottom);
    edge("end", last.right, last.bottom);
    layers.appendChild(host);

    this.onChange({
      page: range.page,
      text: selectedText(model.text, model.breaks, range.start, range.end),
      rotation: this.surface()?.pageRotation ?? 0,
      rects: boxes.map((box) => ({ x: box.left / width, y: box.top / height, width: box.width / width, height: box.height / height })),
    });
  }
}

/** The word at an offset, never reaching into the next visual line. */
function wordAt(model: PageModel, offset: number) {
  let start = 0;
  let end = model.textLength;
  for (const at of model.breaks) {
    if (at <= offset) start = at;
    else { end = at; break; }
  }
  const word = findWordBounds(model.text.slice(start, end), Math.min(offset, end - 1) - start);
  return word ? { start: start + word.start, end: start + word.end } : null;
}
