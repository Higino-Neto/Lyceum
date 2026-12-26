/**
 * The cover Lyceum draws for a book that has none: a cloth binding with the
 * title in Cinzel. The same title always gives the same cover. The letters are
 * shapes, so it looks the same on every system and needs no installed font.
 */
import cinzel from "./cinzel.json";

export const COVER_VIEW = { width: 240, height: 360 };

/** Cloth, letters and mark. */
const TONES = [
  ["#17402f", "#f2f6ef", "#7fe0a8"], ["#1f3350", "#eef3f8", "#a5cdf5"], ["#5a2430", "#fbf0ee", "#f5b5ac"], ["#4a4632", "#f6f1df", "#dccf96"],
  ["#3b2c52", "#f4eff9", "#cfb6f1"], ["#6b4015", "#fdf5e8", "#f6cd86"], ["#1d474a", "#e9f4f3", "#8fd6d3"], ["#2b2e33", "#f1f2f3", "#bcc3cd"],
] as const;

const GLYPHS = cinzel.glyphs as unknown as Record<string, [advance: number, shape: string]>;
const KERNING = cinzel.kerning as Record<string, number>;
/** Units of the shapes per letter height. */
const UNITS = 500;
const LINE_HEIGHT = 1.14;
/** Middle of the cloth, to the right of the spine. */
const CENTER = 135;
const TITLE = { width: 184, top: 30, height: 232, largest: 58, smallest: 17 };
const AUTHOR = { width: 184, baseline: 292, largest: 15, smallest: 10.5 };
const FALLBACK_FONT = "Noto Serif, Noto Serif CJK JP, Noto Sans CJK JP, Georgia, Hiragino Mincho ProN, Yu Mincho, serif";
/** The threads of one direction: two short strokes in every square of 4. */
function threads(direction: 0 | 1, stroke: "h2" | "v2", side: number) {
  let d = "";
  for (let y = 0; y < side; y += 4) {
    for (let x = 0; x < side; x += 4) d += direction === 0 ? `M${x} ${y + 1}${stroke}M${x + 2} ${y + 3}${stroke}` : `M${x + 1} ${y + 2}${stroke}M${x + 3} ${y}${stroke}`;
  }
  return d;
}

const LOGO = '<rect x="30" y="25" width="13" height="65" rx="2"/><rect x="30" y="77" width="60" height="13" rx="2"/><rect x="77" y="25" width="13" height="39" rx="2"/><path d="M89 45 60 25h23v20z"/>';

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const drawable = (text: string) => [...text].every((letter) => letter in GLYPHS);

/** Width of a text one unit high. Letters outside of Cinzel are drawn by the system: about as wide as high for ideograms. */
function widthOf(text: string): number {
  let total = 0;
  let last = "";
  for (const letter of text) {
    total += (GLYPHS[letter]?.[0] ?? (letter.codePointAt(0)! >= 0x2e80 ? UNITS : UNITS * 0.6)) + (KERNING[last + letter] ?? 0);
    last = letter;
  }
  return total / UNITS;
}

/** Ideograms have no spaces: a line can break after any of them. */
const wordsOf = (text: string) => text.replace(/_+/g, " ").match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+/g) ?? [];
const joined = (line: string, word: string) => (line && !(/[\u2e80-\uffef]$/.test(line) && /^[\u2e80-\uffef]/.test(word)) ? `${line} ${word}` : line + word);

function wrap(words: string[], room: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const longer = joined(line, word);
    if (line && widthOf(longer) > room) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  return line ? [...lines, line] : lines;
}

function shorten(text: string, room: number): string {
  if (widthOf(text) <= room) return text;
  let kept = text;
  while (kept && widthOf(`${kept}…`) > room) kept = kept.slice(0, -1);
  return `${kept.replace(/[\s,;:.-]+$/, "")}…`;
}

/** The largest letters with which the title fits; a title too long for the smallest ones is cut. */
function fitTitle(title: string) {
  const words = wordsOf(title);
  for (let size = TITLE.largest; size >= TITLE.smallest; size -= 1) {
    const room = TITLE.width / size;
    const lines = wrap(words, room);
    if (lines.length * size * LINE_HEIGHT <= TITLE.height && lines.every((line) => widthOf(line) <= room)) return { size, lines };
  }
  const size = TITLE.smallest;
  const most = Math.floor(TITLE.height / (size * LINE_HEIGHT));
  const lines = wrap(words, TITLE.width / size);
  const shown = lines.slice(0, most).map((line) => shorten(line, TITLE.width / size));
  if (lines.length > most) shown[most - 1] = shorten(`${shown[most - 1]} ${lines[most]}`, TITLE.width / size);
  return { size, lines: shown };
}

const round = (value: number) => Math.round(value * 100) / 100;

function drawLine(text: string, size: number, baseline: number, color: string): string {
  if (!drawable(text)) {
    return `<text x="${CENTER}" y="${round(baseline)}" font-family="${FALLBACK_FONT}" font-size="${round(size * 0.94)}" font-weight="600" text-anchor="middle" fill="${color}">${escape(text)}</text>`;
  }
  let at = 0;
  let last = "";
  const shapes = [...text].map((letter) => {
    const [advance, shape] = GLYPHS[letter]!;
    at += KERNING[last + letter] ?? 0;
    const drawn = shape ? `<path d="${shape}"${at ? ` transform="translate(${at})"` : ""}/>` : "";
    at += advance;
    last = letter;
    return drawn;
  }).join("");
  const scale = size / UNITS;
  return `<g fill="${color}" transform="translate(${round(CENTER - (at * scale) / 2)} ${round(baseline)}) scale(${round(scale * 1000) / 1000})">${shapes}</g>`;
}

function toneOf(title: string) {
  let hash = 2166136261;
  for (let index = 0; index < title.length; index += 1) hash = Math.imul(hash ^ title.charCodeAt(index), 16777619);
  return TONES[(hash >>> 0) % TONES.length]!;
}

/**
 * The cover as an SVG image. `weave` is the side of the piece of cloth that
 * repeats, a multiple of 4: small ones keep the SVG short, and large ones are
 * drawn many times faster when it becomes a picture of the size of a page.
 */
export function renderBookCover(title: string, author?: string | null, size: { width: number; height: number } = COVER_VIEW, weave = 4): string {
  const name = title.trim() || "Lyceum";
  const [cloth, ink, mark] = toneOf(name);
  const { size: letters, lines } = fitTitle(name);
  const top = TITLE.top + (TITLE.height - lines.length * letters * LINE_HEIGHT) / 2;
  const titleLines = lines.map((line, index) => drawLine(line, letters, top + index * letters * LINE_HEIGHT + letters * 0.93, ink)).join("");
  const writer = author?.trim() ?? "";
  const authorSize = Math.max(AUTHOR.smallest, Math.min(AUTHOR.largest, AUTHOR.width / Math.max(0.1, widthOf(writer))));
  const authorLine = writer ? drawLine(shorten(writer, AUTHOR.width / authorSize), authorSize, AUTHOR.baseline, ink) : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 240 360" preserveAspectRatio="xMidYMid slice"><defs>`
    + `<pattern id="weave" width="${weave}" height="${weave}" patternUnits="userSpaceOnUse"><path d="${threads(0, "h2", weave)}" stroke="${ink}" stroke-opacity=".09"/><path d="${threads(1, "v2", weave)}" stroke="#000" stroke-opacity=".13"/></pattern>`
    + '<linearGradient id="spine" x2="1"><stop offset="0" stop-opacity=".28"/><stop offset=".07" stop-color="#fff" stop-opacity=".1"/><stop offset=".1" stop-opacity=".3"/><stop offset=".13" stop-opacity="0"/></linearGradient></defs>'
    + `<rect width="240" height="360" fill="${cloth}"/><rect width="240" height="360" fill="url(#weave)"/><rect width="240" height="360" fill="url(#spine)"/>`
    + `${titleLines}${authorLine}<g fill="${mark}" transform="translate(125 312) scale(.34) translate(-30 -25)">${LOGO}</g></svg>`;
}
