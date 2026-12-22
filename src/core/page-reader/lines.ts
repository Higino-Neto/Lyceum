import type { PageSpot } from "./look";

const RECORD = 20;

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
