import type { PageSpot } from "./look";

const RECORD = 20;

/** Where another reader left the book, as far as it can tell. */
export interface PlaceHint {
  /** 0-based section of the EPUB, how many there are, and how far into it. */
  section?: number;
  sections?: number;
  sectionProgress?: number;
  /** Of the whole book, 0..1. */
  percentage?: number;
}

const share = (value: number | undefined) => Math.max(0, Math.min(1, value ?? 0));

/**
 * The lines of the pages as the engine set them, in reading order: from a height
 * of a page to the place in the text and back, without the engine. Kept as the
 * bytes it wrote (20 for each line, some 500 KB for a long novel).
 */
export class PageLines {
  private readonly view: DataView;
  private readonly count: number;

  constructor(bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.count = Math.floor(bytes.byteLength / RECORD);
  }

  private chapter = (line: number) => this.view.getUint32(line * RECORD, true);
  private letters = (line: number) => this.view.getUint32(line * RECORD + 4, true);
  private page = (line: number) => this.view.getUint32(line * RECORD + 8, true);
  private bottom = (line: number) => this.view.getFloat32(line * RECORD + 16, true);

  /** The first line for which `after` holds; it must hold for all that follow. */
  private first(after: (line: number) => boolean): number {
    let [low, high] = [0, this.count];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (after(middle)) high = middle;
      else low = middle + 1;
    }
    return low;
  }

  /** The first line of a page that ends below a height, or its last. */
  place(page: number, top: number): string {
    if (!this.count) return "0:0";
    const start = this.first((line) => this.page(line) >= page);
    const end = this.first((line) => this.page(line) > page);
    let line = Math.min(start, this.count - 1);
    for (let at = start; at < end; at += 1) {
      line = at;
      if (this.bottom(at) > top) break;
    }
    return `${this.chapter(line)}:${this.letters(line)}`;
  }

  /** The line closest to where another reader left the book. */
  near(hint: PlaceHint): string {
    if (!this.count) return "0:0";
    const chapters = this.chapter(this.count - 1) + 1;
    let [start, end, part] = [0, this.count, share(hint.percentage)];
    // Sections only mean the same when both readers count as many.
    if (hint.section !== undefined && hint.sections === chapters) {
      const { section } = hint;
      const from = this.first((line) => this.chapter(line) >= section);
      const to = this.first((line) => this.chapter(line) > section);
      if (to > from) [start, end, part] = [from, to, share(hint.sectionProgress)];
    }
    const line = Math.min(end - 1, start + Math.floor((end - start) * part));
    return `${this.chapter(line)}:${this.letters(line)}`;
  }

  /** The line that has a place. */
  find(place: string): PageSpot {
    const [chapter = 0, letters = 0] = place.split(":").map(Number);
    const after = this.first((line) => this.chapter(line) > chapter ||
      (this.chapter(line) === chapter && this.letters(line) > letters));
    const line = Math.max(0, after - 1);
    if (!this.count) return { page: 0, top: 0, bottom: 0 };
    return { page: this.page(line), top: this.view.getFloat32(line * RECORD + 12, true), bottom: this.bottom(line) };
  }
}
