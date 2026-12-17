import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { TextContent } from "pdfjs-dist/types/src/display/api";
import { matchItemRanges, normalizePageText, type NormalizedPageText } from "./pdfText";

type PdfJs = typeof import("pdfjs-dist");

export type PdfLinkTarget = { url: string } | { page: number; offset: number };

interface RenderedPage {
  container: HTMLElement;
  divs: HTMLElement[];
  strings: string[];
  highlighted: Set<number>;
}

/**
 * Text and link layers of the pages on screen, made with pdf.js from the
 * document's text (the page images come from elsewhere). They are built when
 * the reader is idle, one page at a time, at zoom 1; the surface scales them
 * with the page, so zooming never rebuilds them.
 */
export class PdfPageLayers {
  private readonly texts = new Map<number, Promise<TextContent>>();
  private readonly normalized = new Map<number, NormalizedPageText>();
  private readonly rendered = new Map<number, RenderedPage>();
  private readonly pending = new Map<number, { layers: HTMLElement; baseWidth: number }>();
  private timer = 0;
  private disposed = false;
  private highlight: { page: number; ranges: Array<[number, number]>; current: number } | null = null;

  constructor(
    private readonly pdfjs: PdfJs,
    private readonly pdf: PDFDocumentProxy,
    private readonly options: {
      rotation: () => number;
      busy: () => boolean;
      onLink: (target: PdfLinkTarget) => void;
      /** Width of the page at zoom 1 right now (it changes when the phone is turned). */
      baseWidth: (page: number) => number;
      onBuilt: (page: number) => void;
    },
  ) {}

  textContent(page: number): Promise<TextContent> {
    let text = this.texts.get(page);
    if (!text) {
      text = this.pdf.getPage(page).then((proxy) => proxy.getTextContent());
      this.texts.set(page, text);
    }
    return text;
  }

  async normalizedText(page: number) {
    const cached = this.normalized.get(page);
    if (cached) return cached;
    const content = await this.textContent(page);
    const items = content.items.filter((item): item is typeof item & { str: string } => "str" in item);
    const normalized = normalizePageText(items);
    this.normalized.set(page, normalized);
    return normalized;
  }

  /** Queue a page's layers; built when the reader is idle. */
  request(page: number, layers: HTMLElement, baseWidth: number) {
    this.pending.set(page, { layers, baseWidth });
    this.schedule(60);
  }

  forget(page: number) {
    this.pending.delete(page);
    this.rendered.delete(page);
  }

  /** Pages whose layers were built at another rotation or size are rebuilt. */
  reset() {
    this.rendered.clear();
  }

  private schedule(delay: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.next(), delay);
  }

  private async next() {
    if (this.disposed) return;
    if (this.options.busy()) { this.schedule(150); return; }
    const entry = this.pending.entries().next();
    if (entry.done) return;
    const [page, { layers, baseWidth }] = entry.value;
    this.pending.delete(page);
    try {
      await this.build(page, layers, baseWidth);
    } catch {
      // A page without text or links still reads fine.
    }
    if (this.pending.size) this.schedule(16);
  }

  private async build(page: number, layers: HTMLElement, requestedWidth: number) {
    const proxy: PDFPageProxy = await this.pdf.getPage(page);
    if (this.disposed || !layers.isConnected) return;
    const baseWidth = this.options.baseWidth(page) || requestedWidth;
    const rotation = (proxy.rotate + this.options.rotation()) % 360;
    const unit = proxy.getViewport({ scale: 1, rotation });
    const viewport = proxy.getViewport({ scale: baseWidth / unit.width, rotation });
    layers.style.setProperty("--scale-factor", String(viewport.scale));
    layers.dataset.builtWidth = String(baseWidth);
    layers.style.width = `${viewport.width}px`;
    layers.style.height = `${viewport.height}px`;
    layers.style.setProperty("--pdf-fit", "1");
    layers.replaceChildren();

    const content = await this.textContent(page);
    if (this.disposed || !layers.isConnected) return;
    const textContainer = document.createElement("div");
    textContainer.className = "textLayer";
    layers.appendChild(textContainer);
    const textLayer = new this.pdfjs.TextLayer({ textContentSource: content, container: textContainer, viewport });
    await textLayer.render();
    if (this.disposed || !layers.isConnected) return;
    const rendered: RenderedPage = {
      container: textContainer,
      divs: textLayer.textDivs as HTMLElement[],
      strings: textLayer.textContentItemsStr as string[],
      highlighted: new Set(),
    };
    this.rendered.set(page, rendered);
    if (this.highlight?.page === page) this.applyHighlight();
    this.options.onBuilt(page);

    const annotations = await proxy.getAnnotations({ intent: "display" }).catch(() => []);
    if (this.disposed || !layers.isConnected) return;
    const links = document.createElement("div");
    links.className = "lyceum-pdf-links";
    for (const annotation of annotations as Array<{ subtype?: string; rect?: number[]; url?: string; unsafeUrl?: string; dest?: unknown }>) {
      if (annotation.subtype !== "Link" || !annotation.rect) continue;
      const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(annotation.rect);
      const link = document.createElement("a");
      link.className = "lyceum-pdf-link";
      Object.assign(link.style, {
        left: `${Math.min(x1, x2)}px`,
        top: `${Math.min(y1, y2)}px`,
        width: `${Math.abs(x2 - x1)}px`,
        height: `${Math.abs(y2 - y1)}px`,
      });
      const url = annotation.url || annotation.unsafeUrl;
      const dest = annotation.dest;
      if (!url && !dest) continue;
      link.href = url || "#";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (url) this.options.onLink({ url });
        else void this.resolveDestination(dest).then((target) => { if (target) this.options.onLink(target); });
      });
      links.appendChild(link);
    }
    if (links.childElementCount) layers.appendChild(links);
  }

  /** A PDF destination (named or explicit) as a page and how far down it the target is. */
  async resolveDestination(dest: unknown): Promise<{ page: number; offset: number } | null> {
    try {
      const explicit = typeof dest === "string" ? await this.pdf.getDestination(dest) : dest;
      if (!Array.isArray(explicit) || !explicit.length) return null;
      const [ref, kind, , top] = explicit as [unknown, { name?: string } | undefined, number | null, number | null];
      const index = typeof ref === "number" ? ref : await this.pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
      const page = index + 1;
      let offset = 0;
      if ((kind?.name === "XYZ" || kind?.name === "FitH" || kind?.name === "FitBH") && typeof top === "number") {
        const proxy = await this.pdf.getPage(page);
        const [, , , height] = proxy.view;
        if (height > 0) offset = Math.min(0.95, Math.max(0, 1 - top / height));
      }
      return { page, offset };
    } catch {
      return null;
    }
  }

  /** Marks search matches on a page (`current` is the selected one). */
  setHighlight(highlight: { page: number; ranges: Array<[number, number]>; current: number } | null) {
    this.clearHighlight();
    this.highlight = highlight;
    this.applyHighlight();
  }

  private clearHighlight() {
    if (!this.highlight) return;
    const rendered = this.rendered.get(this.highlight.page);
    if (rendered) {
      for (const index of rendered.highlighted) {
        const div = rendered.divs[index];
        if (div) div.textContent = rendered.strings[index] ?? div.textContent;
      }
      rendered.highlighted.clear();
    }
  }

  private applyHighlight() {
    const highlight = this.highlight;
    if (!highlight) return;
    const rendered = this.rendered.get(highlight.page);
    const normalized = this.normalized.get(highlight.page);
    if (!rendered || !normalized) return;
    const perItem = new Map<number, Array<{ start: number; end: number; selected: boolean }>>();
    highlight.ranges.forEach(([start, end], matchIndex) => {
      for (const [item, [from, to]] of matchItemRanges(normalized, start, end)) {
        const list = perItem.get(item) || [];
        list.push({ start: from, end: to, selected: matchIndex === highlight.current });
        perItem.set(item, list);
      }
    });
    for (const [item, ranges] of perItem) {
      const div = rendered.divs[item];
      const text = rendered.strings[item];
      if (!div || text === undefined) continue;
      ranges.sort((a, b) => a.start - b.start);
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const range of ranges) {
        if (range.start > cursor) fragment.append(text.slice(cursor, range.start));
        const mark = document.createElement("span");
        mark.className = range.selected ? "highlight selected" : "highlight";
        mark.textContent = text.slice(Math.max(cursor, range.start), range.end);
        fragment.append(mark);
        cursor = Math.max(cursor, range.end);
      }
      if (cursor < text.length) fragment.append(text.slice(cursor));
      div.replaceChildren(fragment);
      rendered.highlighted.add(item);
    }
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
    this.pending.clear();
    this.rendered.clear();
  }
}
