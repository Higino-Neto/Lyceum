import { encodePng, toBase64 } from "./media";
import { mapSymbolChar, isSymbolFont } from "./symbols";

/**
 * Windows metafiles (EMF/WMF) and TIFF, which browsers and e-readers cannot
 * display, converted to SVG/PNG. Word documents carry them for pasted charts,
 * legacy equations (Equation 3.0 / MathType previews are WMF) and screenshots.
 *
 * The GDI subset implemented here is what Office and MathType emit: lines,
 * polygons, Béziers, paths, rectangles/ellipses/arcs, text with fonts and
 * alignment, DIB bitmaps, world transforms, window/viewport mapping, save and
 * restore, and rectangle clipping. EMF+ records are skipped; Office writes
 * "dual" files whose GDI records draw the same picture.
 */

export interface ConvertedImage {
  data: Uint8Array;
  mediaType: string;
}

// ----- shared drawing state ------------------------------------------------------

interface Pen {
  style: number;
  width: number;
  color: string;
  cosmetic: boolean;
}

interface Brush {
  style: number;
  color: string;
}

interface Font {
  height: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  face: string;
  escapement: number;
}

type GdiObject = { kind: "pen"; pen: Pen } | { kind: "brush"; brush: Brush } | { kind: "font"; font: Font } | { kind: "other" };

interface Matrix {
  a: number; b: number; c: number; d: number; e: number; f: number;
}

interface DcState {
  pen: Pen;
  brush: Brush;
  font: Font;
  textColor: string;
  bkColor: string;
  bkMode: number;
  textAlign: number;
  polyFill: number;
  windowOrg: [number, number];
  windowExt: [number, number];
  viewportOrg: [number, number];
  viewportExt: [number, number];
  mapMode: number;
  world: Matrix;
  position: [number, number];
  clip: [number, number, number, number] | null;
}

const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function defaultState(): DcState {
  return {
    pen: { style: 0, width: 1, color: "#000000", cosmetic: true },
    brush: { style: 0, color: "#FFFFFF" },
    font: { height: 12, weight: 400, italic: false, underline: false, strike: false, face: "Arial", escapement: 0 },
    textColor: "#000000",
    bkColor: "#FFFFFF",
    bkMode: 2,
    textAlign: 0,
    polyFill: 1,
    windowOrg: [0, 0],
    windowExt: [1, 1],
    viewportOrg: [0, 0],
    viewportExt: [1, 1],
    mapMode: 1,
    world: { ...IDENTITY },
    position: [0, 0],
    clip: null,
  };
}

function cloneState(state: DcState): DcState {
  return {
    ...state,
    pen: { ...state.pen },
    brush: { ...state.brush },
    font: { ...state.font },
    windowOrg: [...state.windowOrg],
    windowExt: [...state.windowExt],
    viewportOrg: [...state.viewportOrg],
    viewportExt: [...state.viewportExt],
    world: { ...state.world },
    position: [...state.position],
    clip: state.clip ? [...state.clip] : null,
  };
}

function colorRef(value: number): string {
  const r = value & 0xff;
  const g = (value >>> 8) & 0xff;
  const b = (value >>> 16) & 0xff;
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return {
    a: m.a * n.a + m.b * n.c,
    b: m.a * n.b + m.b * n.d,
    c: m.c * n.a + m.d * n.c,
    d: m.c * n.b + m.d * n.d,
    e: m.e * n.a + m.f * n.c + n.e,
    f: m.e * n.b + m.f * n.d + n.f,
  };
}

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmt(value: number) {
  return Number.isFinite(value) ? String(Math.round(value * 100) / 100) : "0";
}

const FONT_FALLBACK: Array<[RegExp, string]> = [
  [/times/i, '"Times New Roman","Liberation Serif",Tinos,serif'],
  [/arial|helvetica/i, 'Arial,"Liberation Sans",Arimo,sans-serif'],
  [/calibri/i, 'Calibri,Carlito,sans-serif'],
  [/cambria/i, 'Cambria,Caladea,serif'],
  [/courier/i, '"Courier New","Liberation Mono",monospace'],
  [/symbol|mt extra|wingdings/i, '"Times New Roman","DejaVu Serif",serif'],
];

function fontFamily(face: string) {
  for (const [pattern, stack] of FONT_FALLBACK) if (pattern.test(face)) return stack;
  return `"${face.replace(/"/g, "")}",sans-serif`;
}

/** MT Extra (MathType) private glyphs that matter in equations. */
const MT_EXTRA: Record<number, string> = {
  0x41: "⋯", 0x42: "⋮", 0x43: "⋰", 0x44: "⋱", 0x51: "∷", 0x6c: "ℓ", 0x68: "ℏ", 0x76: "⃗",
  0x24: "∓", 0x25: "≅", 0x26: "∝", 0x45: "⃖", 0x5c: "∖", 0x60: "‵", 0x6b: "ϰ", 0x71: "ϑ",
  0xe5: "∑", 0x2d: "−", 0x22: "∀", 0x23: "∃",
};

function mapFontText(face: string, text: string) {
  if (/mt extra/i.test(face)) return [...text].map((character) => MT_EXTRA[character.charCodeAt(0) & 0xff] ?? character).join("");
  if (isSymbolFont(face)) return [...text].map((character) => mapSymbolChar(face, character.charCodeAt(0)) ?? character).join("");
  return text;
}

// ----- SVG builder -----------------------------------------------------------------

class SvgCanvas {
  readonly parts: string[] = [];
  private clipCount = 0;
  private currentClipKey: string | null = null;
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  drawingOps = 0;
  bitmapOps: Array<{ x: number; y: number; w: number; h: number; png: Uint8Array }> = [];

  track(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.minX = Math.min(this.minX, x);
    this.minY = Math.min(this.minY, y);
    this.maxX = Math.max(this.maxX, x);
    this.maxY = Math.max(this.maxY, y);
  }

  setClip(clip: [number, number, number, number] | null) {
    const key = clip ? clip.map(fmt).join(",") : null;
    if (key === this.currentClipKey) return;
    if (this.currentClipKey !== null) this.parts.push("</g>");
    this.currentClipKey = key;
    if (clip) {
      const id = `c${++this.clipCount}`;
      const [x1, y1, x2, y2] = clip;
      this.parts.push(`<clipPath id="${id}"><rect x="${fmt(Math.min(x1, x2))}" y="${fmt(Math.min(y1, y2))}" width="${fmt(Math.abs(x2 - x1))}" height="${fmt(Math.abs(y2 - y1))}"/></clipPath><g clip-path="url(#${id})">`);
    }
  }

  close() {
    if (this.currentClipKey !== null) this.parts.push("</g>");
    this.currentClipKey = null;
  }

  add(element: string) {
    this.drawingOps += 1;
    this.parts.push(element);
  }
}

interface Renderer {
  state: DcState;
  canvas: SvgCanvas;
  path: string[] | null;
  /** Device units per logical unit, for pen widths and font sizes. */
  scale(): number;
  map(x: number, y: number): [number, number];
}

function makeRenderer(): Renderer {
  const renderer: Renderer = {
    state: defaultState(),
    canvas: new SvgCanvas(),
    path: null,
    scale() {
      const state = renderer.state;
      const world = Math.sqrt(Math.abs(state.world.a * state.world.d - state.world.b * state.world.c)) || 1;
      if (state.mapMode === 7 || state.mapMode === 8) {
        const sx = Math.abs(state.viewportExt[0] / (state.windowExt[0] || 1));
        const sy = Math.abs(state.viewportExt[1] / (state.windowExt[1] || 1));
        return world * Math.sqrt(sx * sy);
      }
      return world;
    },
    map(x, y) {
      const state = renderer.state;
      const w = state.world;
      let px = x * w.a + y * w.c + w.e;
      let py = x * w.b + y * w.d + w.f;
      if (state.mapMode === 7 || state.mapMode === 8) {
        px = (px - state.windowOrg[0]) * (state.viewportExt[0] / (state.windowExt[0] || 1)) + state.viewportOrg[0];
        py = (py - state.windowOrg[1]) * (state.viewportExt[1] / (state.windowExt[1] || 1)) + state.viewportOrg[1];
      } else {
        px = px - state.windowOrg[0] + state.viewportOrg[0];
        py = py - state.windowOrg[1] + state.viewportOrg[1];
      }
      renderer.canvas.track(px, py);
      return [px, py];
    },
  };
  return renderer;
}

const DASHES: Record<number, string> = { 1: "6,3", 2: "1.5,2", 3: "6,2,1.5,2", 4: "6,2,1.5,2,1.5,2" };

function strokeAttrs(renderer: Renderer): string {
  const pen = renderer.state.pen;
  if (pen.style === 5) return ' stroke="none"';
  const width = pen.cosmetic ? 1 : Math.max(0.5, pen.width * renderer.scale());
  const dash = DASHES[pen.style];
  return ` stroke="${pen.color}" stroke-width="${fmt(width)}"${dash ? ` stroke-dasharray="${dash.split(",").map((value) => fmt(Number(value) * width)).join(",")}"` : ""} stroke-linejoin="round"`;
}

function fillAttrs(renderer: Renderer): string {
  const brush = renderer.state.brush;
  if (brush.style === 1) return ' fill="none"';
  const rule = renderer.state.polyFill === 1 ? ' fill-rule="evenodd"' : "";
  return ` fill="${brush.color}"${rule}`;
}

function emitShape(renderer: Renderer, d: string, fill: boolean, stroke: boolean) {
  if (renderer.path) {
    renderer.path.push(d);
    return;
  }
  renderer.canvas.setClip(renderer.state.clip);
  renderer.canvas.add(`<path d="${d}"${fill ? fillAttrs(renderer) : ' fill="none"'}${stroke ? strokeAttrs(renderer) : ' stroke="none"'}/>`);
}

function polyPath(renderer: Renderer, points: Array<[number, number]>, close: boolean) {
  if (points.length === 0) return "";
  const mapped = points.map(([x, y]) => renderer.map(x, y));
  return `M${mapped.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join("L")}${close ? "Z" : ""}`;
}

function bezierPath(renderer: Renderer, points: Array<[number, number]>, start?: [number, number]) {
  const all = start ? [start, ...points] : points;
  if (all.length < 4) return polyPath(renderer, all, false);
  const mapped = all.map(([x, y]) => renderer.map(x, y));
  let d = `M${fmt(mapped[0]![0])} ${fmt(mapped[0]![1])}`;
  for (let index = 1; index + 2 < mapped.length; index += 3) {
    const [a, b, c] = [mapped[index]!, mapped[index + 1]!, mapped[index + 2]!];
    d += `C${fmt(a[0])} ${fmt(a[1])} ${fmt(b[0])} ${fmt(b[1])} ${fmt(c[0])} ${fmt(c[1])}`;
  }
  return d;
}

function rectPath(renderer: Renderer, left: number, top: number, right: number, bottom: number) {
  return polyPath(renderer, [[left, top], [right, top], [right, bottom], [left, bottom]], true);
}

function ellipsePath(renderer: Renderer, left: number, top: number, right: number, bottom: number) {
  const [x1, y1] = renderer.map(left, top);
  const [x2, y2] = renderer.map(right, bottom);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const rx = Math.abs(x2 - x1) / 2;
  const ry = Math.abs(y2 - y1) / 2;
  return `M${fmt(cx - rx)} ${fmt(cy)}A${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(cx + rx)} ${fmt(cy)}A${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(cx - rx)} ${fmt(cy)}Z`;
}

function roundRectPath(renderer: Renderer, left: number, top: number, right: number, bottom: number, width: number, height: number) {
  const [x1, y1] = renderer.map(Math.min(left, right), Math.min(top, bottom));
  const [x2, y2] = renderer.map(Math.max(left, right), Math.max(top, bottom));
  const scale = renderer.scale();
  const rx = Math.min(Math.abs(x2 - x1) / 2, (width * scale) / 2);
  const ry = Math.min(Math.abs(y2 - y1) / 2, (height * scale) / 2);
  return `M${fmt(x1 + rx)} ${fmt(y1)}H${fmt(x2 - rx)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x2)} ${fmt(y1 + ry)}V${fmt(y2 - ry)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x2 - rx)} ${fmt(y2)}H${fmt(x1 + rx)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x1)} ${fmt(y2 - ry)}V${fmt(y1 + ry)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x1 + rx)} ${fmt(y1)}Z`;
}

/** Arc/Pie/Chord: GDI arcs run counter-clockwise from the start radial to the end radial. */
function arcPath(renderer: Renderer, box: [number, number, number, number], start: [number, number], end: [number, number], kind: "arc" | "pie" | "chord") {
  const [l, t, r, b] = box;
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  const rx = Math.abs(r - l) / 2;
  const ry = Math.abs(b - t) / 2;
  const angle = ([x, y]: [number, number]) => Math.atan2((y - cy) / (ry || 1), (x - cx) / (rx || 1));
  const a1 = angle(start);
  const a2 = angle(end);
  const point = (a: number): [number, number] => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  const p1 = renderer.map(...point(a1));
  const p2 = renderer.map(...point(a2));
  let sweep = a1 - a2;
  while (sweep <= 0) sweep += Math.PI * 2;
  const [mx1, my1] = renderer.map(cx - rx, cy - ry);
  const [mx2, my2] = renderer.map(cx + rx, cy + ry);
  const srx = Math.abs(mx2 - mx1) / 2;
  const sry = Math.abs(my2 - my1) / 2;
  let d = `M${fmt(p1[0])} ${fmt(p1[1])}A${fmt(srx)} ${fmt(sry)} 0 ${sweep > Math.PI ? 1 : 0} 0 ${fmt(p2[0])} ${fmt(p2[1])}`;
  if (kind === "pie") {
    const center = renderer.map(cx, cy);
    d += `L${fmt(center[0])} ${fmt(center[1])}Z`;
  } else if (kind === "chord") d += "Z";
  return d;
}

function drawText(renderer: Renderer, x: number, y: number, text: string, dx: number[] | null) {
  if (!text) return;
  const state = renderer.state;
  const font = state.font;
  const content = mapFontText(font.face, text);
  const updateCp = (state.textAlign & 1) === 1;
  const origin: [number, number] = updateCp ? state.position : [x, y];
  const [px, py] = renderer.map(origin[0], origin[1]);
  const size = Math.max(1, Math.abs(font.height) * renderer.scale() * (font.height < 0 ? 1 : 0.86));
  const horizontal = state.textAlign & 6;
  const vertical = state.textAlign & 24;
  const anchor = horizontal === 6 ? "middle" : horizontal === 2 ? "end" : "start";
  const baseline = vertical === 24 ? "alphabetic" : vertical === 8 ? "text-after-edge" : "text-before-edge";
  const totalAdvance = dx ? dx.reduce((sum, value) => sum + value, 0) * renderer.scale() : 0;
  const rotation = font.escapement ? ` transform="rotate(${fmt(-font.escapement / 10)} ${fmt(px)} ${fmt(py)})"` : "";
  const decoration = font.underline || font.strike ? ` text-decoration="${[font.underline ? "underline" : "", font.strike ? "line-through" : ""].filter(Boolean).join(" ")}"` : "";
  const length = totalAdvance > 0 && content.length > 1 ? ` textLength="${fmt(totalAdvance)}" lengthAdjust="spacingAndGlyphs"` : "";
  renderer.canvas.setClip(state.clip);
  renderer.canvas.add(`<text x="${fmt(px)}" y="${fmt(py)}" font-family='${fontFamily(font.face)}' font-size="${fmt(size)}"${font.weight >= 600 ? ' font-weight="bold"' : ""}${font.italic ? ' font-style="italic"' : ""} fill="${state.textColor}" text-anchor="${anchor}" dominant-baseline="${baseline}"${decoration}${length}${rotation} xml:space="preserve">${escapeXml(content)}</text>`);
  renderer.canvas.track(px + (totalAdvance || size * content.length * 0.5), py + size);
  if (updateCp) state.position = [origin[0] + (dx ? dx.reduce((sum, value) => sum + value, 0) : 0), origin[1]];
}

// ----- DIB -------------------------------------------------------------------------

/** Decodes a device-independent bitmap (BITMAPINFO + bits) to PNG. */
export function dibToPng(view: DataView, infoOffset: number, infoSize: number, bitsOffset: number, bitsSize: number): { png: Uint8Array; width: number; height: number } | null {
  if (infoSize < 12 || infoOffset + infoSize > view.byteLength) return null;
  const headerSize = view.getUint32(infoOffset, true);
  let width: number;
  let height: number;
  let bitCount: number;
  let compression = 0;
  let colorsUsed = 0;
  if (headerSize === 12) {
    width = view.getUint16(infoOffset + 4, true);
    height = view.getInt16(infoOffset + 6, true);
    bitCount = view.getUint16(infoOffset + 10, true);
  } else {
    width = view.getInt32(infoOffset + 4, true);
    height = view.getInt32(infoOffset + 8, true);
    bitCount = view.getUint16(infoOffset + 14, true);
    compression = view.getUint32(infoOffset + 16, true);
    colorsUsed = view.getUint32(infoOffset + 32, true);
  }
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  // BI_JPEG / BI_PNG: the bits are a complete image file.
  if (compression === 4 || compression === 5) {
    const data = bytes.slice(bitsOffset, bitsOffset + bitsSize);
    return { png: data, width: Math.abs(width), height: Math.abs(height) };
  }
  if (width <= 0 || width > 20000 || Math.abs(height) > 20000) return null;
  const bottomUp = height > 0;
  const rows = Math.abs(height);
  const paletteOffset = infoOffset + headerSize + (compression === 3 && headerSize === 40 ? 12 : 0);
  const paletteEntries = bitCount <= 8 ? colorsUsed || 1 << bitCount : 0;
  const entrySize = headerSize === 12 ? 3 : 4;
  const palette: Array<[number, number, number]> = [];
  for (let index = 0; index < paletteEntries; index += 1) {
    const offset = paletteOffset + index * entrySize;
    if (offset + 3 > view.byteLength) break;
    palette.push([bytes[offset + 2]!, bytes[offset + 1]!, bytes[offset]!]);
  }
  let masks: [number, number, number] = bitCount === 16 ? [0x7c00, 0x03e0, 0x001f] : [0xff0000, 0xff00, 0xff];
  if (compression === 3) {
    const maskOffset = headerSize >= 52 ? infoOffset + 40 : infoOffset + headerSize;
    masks = [view.getUint32(maskOffset, true), view.getUint32(maskOffset + 4, true), view.getUint32(maskOffset + 8, true)];
  }
  if (compression !== 0 && compression !== 3) return null; // RLE bitmaps are rare in Office files.
  const stride = Math.floor((width * bitCount + 31) / 32) * 4;
  if (bitsOffset + stride * rows > view.byteLength + stride) return null;
  const rgba = new Uint8Array(width * rows * 4);
  const channel = (value: number, mask: number) => {
    if (!mask) return 0;
    let shift = 0;
    while (((mask >>> shift) & 1) === 0 && shift < 32) shift += 1;
    const max = mask >>> shift;
    return Math.round((((value & mask) >>> shift) / max) * 255);
  };
  let anyAlpha = false;
  for (let row = 0; row < rows; row += 1) {
    const sourceRow = bottomUp ? rows - 1 - row : row;
    const rowOffset = bitsOffset + sourceRow * stride;
    for (let x = 0; x < width; x += 1) {
      const out = (row * width + x) * 4;
      let r: number;
      let g: number;
      let b: number;
      let a = 255;
      if (bitCount <= 8) {
        const bitIndex = x * bitCount;
        const byte = bytes[rowOffset + (bitIndex >> 3)] ?? 0;
        const index = (byte >> (8 - bitCount - (bitIndex & 7))) & ((1 << bitCount) - 1);
        [r, g, b] = palette[index] ?? [0, 0, 0];
      } else if (bitCount === 16) {
        const value = view.getUint16(rowOffset + x * 2, true);
        r = channel(value, masks[0]);
        g = channel(value, masks[1]);
        b = channel(value, masks[2]);
      } else if (bitCount === 24) {
        b = bytes[rowOffset + x * 3] ?? 0;
        g = bytes[rowOffset + x * 3 + 1] ?? 0;
        r = bytes[rowOffset + x * 3 + 2] ?? 0;
      } else if (bitCount === 32) {
        if (compression === 3) {
          const value = view.getUint32(rowOffset + x * 4, true);
          r = channel(value, masks[0]);
          g = channel(value, masks[1]);
          b = channel(value, masks[2]);
        } else {
          b = bytes[rowOffset + x * 4] ?? 0;
          g = bytes[rowOffset + x * 4 + 1] ?? 0;
          r = bytes[rowOffset + x * 4 + 2] ?? 0;
          a = bytes[rowOffset + x * 4 + 3] ?? 0;
          if (a) anyAlpha = true;
        }
      } else return null;
      rgba[out] = r;
      rgba[out + 1] = g;
      rgba[out + 2] = b;
      rgba[out + 3] = a;
    }
  }
  // 32-bit DIBs usually leave alpha at 0 meaning "opaque".
  if (bitCount === 32 && compression !== 3 && !anyAlpha) for (let index = 3; index < rgba.length; index += 4) rgba[index] = 255;
  return { png: encodePng(width, rows, rgba), width, height: rows };
}

function drawBitmap(renderer: Renderer, x: number, y: number, w: number, h: number, png: Uint8Array) {
  const [x1, y1] = renderer.map(x, y);
  const [x2, y2] = renderer.map(x + w, y + h);
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  const mediaType = png[0] === 0xff ? "image/jpeg" : "image/png";
  renderer.canvas.bitmapOps.push({ x: left, y: top, w: width, h: height, png });
  renderer.canvas.setClip(renderer.state.clip);
  renderer.canvas.add(`<image x="${fmt(left)}" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(height)}" preserveAspectRatio="none" href="data:${mediaType};base64,${toBase64(png)}"/>`);
}

function fillRect(renderer: Renderer, x: number, y: number, w: number, h: number, color: string) {
  const d = rectPath(renderer, x, y, x + w, y + h);
  renderer.canvas.setClip(renderer.state.clip);
  renderer.canvas.add(`<path d="${d}" fill="${color}" stroke="none"/>`);
}

// ----- EMF -------------------------------------------------------------------------

function readUtf16(view: DataView, offset: number, count: number): string {
  let text = "";
  for (let index = 0; index < count; index += 1) {
    if (offset + index * 2 + 2 > view.byteLength) break;
    text += String.fromCharCode(view.getUint16(offset + index * 2, true));
  }
  return text;
}

function stockObject(index: number): GdiObject | null {
  switch (index) {
    case 0: return { kind: "brush", brush: { style: 0, color: "#FFFFFF" } };
    case 1: return { kind: "brush", brush: { style: 0, color: "#C0C0C0" } };
    case 2: return { kind: "brush", brush: { style: 0, color: "#808080" } };
    case 3: return { kind: "brush", brush: { style: 0, color: "#404040" } };
    case 4: return { kind: "brush", brush: { style: 0, color: "#000000" } };
    case 5: return { kind: "brush", brush: { style: 1, color: "#000000" } };
    case 6: return { kind: "pen", pen: { style: 0, width: 1, color: "#FFFFFF", cosmetic: true } };
    case 7: return { kind: "pen", pen: { style: 0, width: 1, color: "#000000", cosmetic: true } };
    case 8: return { kind: "pen", pen: { style: 5, width: 1, color: "#000000", cosmetic: true } };
    case 10: case 11: case 12: case 13: case 14: case 16: case 17:
      return { kind: "font", font: { height: -12, weight: 400, italic: false, underline: false, strike: false, face: index === 10 || index === 11 ? "Courier New" : "Arial", escapement: 0 } };
    default: return null;
  }
}

function selectObject(renderer: Renderer, object: GdiObject | null | undefined) {
  if (!object) return;
  if (object.kind === "pen") renderer.state.pen = { ...object.pen };
  else if (object.kind === "brush") renderer.state.brush = { ...object.brush };
  else if (object.kind === "font") renderer.state.font = { ...object.font };
}

function points32(view: DataView, offset: number, count: number): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (let index = 0; index < count && offset + index * 8 + 8 <= view.byteLength; index += 1) {
    result.push([view.getInt32(offset + index * 8, true), view.getInt32(offset + index * 8 + 4, true)]);
  }
  return result;
}

function points16(view: DataView, offset: number, count: number): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (let index = 0; index < count && offset + index * 4 + 4 <= view.byteLength; index += 1) {
    result.push([view.getInt16(offset + index * 4, true), view.getInt16(offset + index * 4 + 2, true)]);
  }
  return result;
}

interface EmfResult {
  svg: string;
  canvas: SvgCanvas;
  widthPt: number;
  heightPt: number;
}

function parseEmf(data: Uint8Array): EmfResult | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.byteLength < 88 || view.getUint32(0, true) !== 1) return null;
  const bounds = [view.getInt32(8, true), view.getInt32(12, true), view.getInt32(16, true), view.getInt32(20, true)];
  const frame = [view.getInt32(24, true), view.getInt32(28, true), view.getInt32(32, true), view.getInt32(36, true)];
  const renderer = makeRenderer();
  const objects = new Map<number, GdiObject>();
  const saved: DcState[] = [];
  let offset = 0;
  let guard = 0;
  while (offset + 8 <= view.byteLength && guard++ < 2_000_000) {
    const type = view.getUint32(offset, true);
    const size = view.getUint32(offset + 4, true);
    if (size < 8 || offset + size > view.byteLength) break;
    const at = (relative: number) => offset + relative;
    const i32 = (relative: number) => view.getInt32(at(relative), true);
    const u32 = (relative: number) => view.getUint32(at(relative), true);
    const state = renderer.state;
    switch (type) {
      case 14: offset = view.byteLength; continue; // EOF
      case 9: state.windowExt = [i32(8), i32(12)]; break;
      case 10: state.windowOrg = [i32(8), i32(12)]; break;
      case 11: state.viewportExt = [i32(8), i32(12)]; break;
      case 12: state.viewportOrg = [i32(8), i32(12)]; break;
      case 17: state.mapMode = u32(8); break;
      case 18: state.bkMode = u32(8); break;
      case 19: state.polyFill = u32(8); break;
      case 22: state.textAlign = u32(8); break;
      case 24: state.textColor = colorRef(u32(8)); break;
      case 25: state.bkColor = colorRef(u32(8)); break;
      case 27: state.position = [i32(8), i32(12)]; if (renderer.path) renderer.path.push(`M${renderer.map(i32(8), i32(12)).map(fmt).join(" ")}`); break;
      case 54: {
        const target: [number, number] = [i32(8), i32(12)];
        emitShape(renderer, polyPath(renderer, [state.position, target], false), false, true);
        state.position = target;
        break;
      }
      case 33: saved.push(cloneState(state)); break;
      case 34: {
        const relative = i32(8);
        let restored: DcState | undefined;
        for (let count = 0; count < Math.abs(relative || 1); count += 1) restored = saved.pop();
        if (restored) renderer.state = restored;
        break;
      }
      case 35: state.world = { a: view.getFloat32(at(8), true), b: view.getFloat32(at(12), true), c: view.getFloat32(at(16), true), d: view.getFloat32(at(20), true), e: view.getFloat32(at(24), true), f: view.getFloat32(at(28), true) }; break;
      case 36: {
        const matrix: Matrix = { a: view.getFloat32(at(8), true), b: view.getFloat32(at(12), true), c: view.getFloat32(at(16), true), d: view.getFloat32(at(20), true), e: view.getFloat32(at(24), true), f: view.getFloat32(at(28), true) };
        const mode = u32(32);
        if (mode === 1) state.world = { ...IDENTITY };
        else if (mode === 2) state.world = multiply(matrix, state.world);
        else if (mode === 3) state.world = multiply(state.world, matrix);
        else if (mode === 4) state.world = matrix;
        break;
      }
      case 37: {
        const index = u32(8);
        selectObject(renderer, index & 0x80000000 ? stockObject(index & 0x7fffffff) : objects.get(index));
        break;
      }
      case 38: objects.set(u32(8), { kind: "pen", pen: { style: u32(12) & 0x0f, width: Math.max(1, i32(16)), color: colorRef(u32(24)), cosmetic: i32(16) <= 1 } }); break;
      case 95: { // EXTCREATEPEN
        const penStyle = u32(28);
        const width = u32(32);
        objects.set(u32(8), { kind: "pen", pen: { style: penStyle & 0x0f, width, color: colorRef(u32(40)), cosmetic: (penStyle & 0x10000) === 0 } });
        break;
      }
      case 39: objects.set(u32(8), { kind: "brush", brush: { style: u32(12) === 2 ? 0 : u32(12), color: colorRef(u32(16)) } }); break;
      case 93: case 94: objects.set(u32(8), { kind: "brush", brush: { style: 0, color: "#808080" } }); break;
      case 82: { // EXTCREATEFONTINDIRECTW
        objects.set(u32(8), {
          kind: "font",
          font: {
            height: i32(12),
            escapement: i32(20),
            weight: i32(28),
            italic: view.getUint8(at(32)) !== 0,
            underline: view.getUint8(at(33)) !== 0,
            strike: view.getUint8(at(34)) !== 0,
            face: readUtf16(view, at(40), 32).replace(/\0.*$/, "") || "Arial",
          },
        });
        break;
      }
      case 40: objects.delete(u32(8)); break;
      case 42: emitShape(renderer, ellipsePath(renderer, i32(8), i32(12), i32(16), i32(20)), true, true); break;
      case 43: emitShape(renderer, rectPath(renderer, i32(8), i32(12), i32(16), i32(20)), true, true); break;
      case 44: emitShape(renderer, roundRectPath(renderer, i32(8), i32(12), i32(16), i32(20), i32(24), i32(28)), true, true); break;
      case 45: case 46: case 47: case 55: {
        const kind = type === 46 ? "chord" : type === 47 ? "pie" : "arc";
        emitShape(renderer, arcPath(renderer, [i32(8), i32(12), i32(16), i32(20)], [i32(24), i32(28)], [i32(32), i32(36)], kind), kind !== "arc", true);
        break;
      }
      case 2: case 3: case 4: case 5: case 6: case 85: case 86: case 87: case 88: case 89: {
        const sixteen = type >= 85;
        const count = u32(24);
        const points = sixteen ? points16(view, at(28), count) : points32(view, at(28), count);
        const base = sixteen ? type - 83 : type;
        if (base === 2) emitShape(renderer, bezierPath(renderer, points), false, true);
        else if (base === 3) emitShape(renderer, polyPath(renderer, points, true), true, true);
        else if (base === 4) emitShape(renderer, polyPath(renderer, points, false), false, true);
        else if (base === 5) {
          emitShape(renderer, renderer.path ? bezierPath(renderer, points).replace(/^M[^C]*/, "") : bezierPath(renderer, points, state.position), false, true);
          if (points.length) state.position = points[points.length - 1]!;
        } else if (base === 6) {
          emitShape(renderer, renderer.path ? polyPath(renderer, points, false).replace(/^M/, "L") : polyPath(renderer, [state.position, ...points], false), false, true);
          if (points.length) state.position = points[points.length - 1]!;
        }
        break;
      }
      case 7: case 8: case 90: case 91: {
        const sixteen = type >= 90;
        const polygons = u32(24);
        const counts: number[] = [];
        for (let index = 0; index < polygons; index += 1) counts.push(u32(32 + index * 4));
        let pointOffset = at(32 + polygons * 4);
        let d = "";
        for (const count of counts) {
          const points = sixteen ? points16(view, pointOffset, count) : points32(view, pointOffset, count);
          pointOffset += count * (sixteen ? 4 : 8);
          d += polyPath(renderer, points, type === 8 || type === 91);
        }
        emitShape(renderer, d, type === 8 || type === 91, true);
        break;
      }
      case 59: renderer.path = []; break;
      case 60: break;
      case 61: if (renderer.path) renderer.path.push("Z"); break;
      case 68: renderer.path = null; break;
      case 62: case 63: case 64: {
        const d = (renderer.path ?? []).join("");
        renderer.path = null;
        if (d) emitShape(renderer, d, type !== 64, type !== 62);
        break;
      }
      case 67: renderer.path = null; break;
      case 30: { // INTERSECTCLIPRECT
        const [x1, y1] = renderer.map(i32(8), i32(12));
        const [x2, y2] = renderer.map(i32(16), i32(20));
        const current = state.clip;
        state.clip = current
          ? [Math.max(current[0], Math.min(x1, x2)), Math.max(current[1], Math.min(y1, y2)), Math.min(current[2], Math.max(x1, x2)), Math.min(current[3], Math.max(y1, y2))]
          : [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
        break;
      }
      case 75: if (u32(12) === 5 || u32(8) === 0) state.clip = null; break; // EXTSELECTCLIPRGN with RGN_COPY/empty resets
      case 83: case 84: { // EXTTEXTOUTA / W
        const reference: [number, number] = [i32(36), i32(40)];
        const chars = u32(44);
        const stringOffset = u32(48);
        const dxOffset = u32(68);
        const text = type === 84
          ? readUtf16(view, at(stringOffset), chars)
          : new TextDecoder("windows-1252").decode(data.subarray(at(stringOffset), at(stringOffset) + chars));
        const dx: number[] = [];
        if (dxOffset) for (let index = 0; index < chars; index += 1) if (at(dxOffset) + index * 4 + 4 <= view.byteLength) dx.push(view.getInt32(at(dxOffset) + index * 4, true));
        drawText(renderer, reference[0], reference[1], text, dx.length === chars ? dx : null);
        break;
      }
      case 81: { // STRETCHDIBITS
        const bitmap = dibToPng(view, at(u32(48)), u32(52), at(u32(56)), u32(60));
        if (bitmap) drawBitmap(renderer, i32(24), i32(28), i32(64), i32(68), bitmap.png);
        break;
      }
      case 80: { // SETDIBITSTODEVICE
        const bitmap = dibToPng(view, at(u32(48)), u32(52), at(u32(56)), u32(60));
        if (bitmap) drawBitmap(renderer, i32(24), i32(28), i32(40), i32(44), bitmap.png);
        break;
      }
      case 76: case 77: { // BITBLT / STRETCHBLT
        const x = i32(24);
        const y = i32(28);
        const w = i32(32);
        const h = i32(36);
        const rop = u32(40);
        const infoOffset = u32(84);
        const infoSize = u32(88);
        if (infoSize > 0) {
          const bitmap = dibToPng(view, at(infoOffset), infoSize, at(u32(92)), u32(96));
          if (bitmap) drawBitmap(renderer, x, y, w, h, bitmap.png);
        } else if (rop === 0x00f00021) fillRect(renderer, x, y, w, h, state.brush.color);
        else if (rop === 0x00ff0062) fillRect(renderer, x, y, w, h, "#FFFFFF");
        else if (rop === 0x00000042) fillRect(renderer, x, y, w, h, "#000000");
        break;
      }
      default:
        break;
    }
    offset += size;
  }
  renderer.canvas.close();
  const canvas = renderer.canvas;
  let viewBox: [number, number, number, number];
  if (bounds[2]! > bounds[0]! && bounds[3]! > bounds[1]!) viewBox = [bounds[0]!, bounds[1]!, bounds[2]! - bounds[0]! + 1, bounds[3]! - bounds[1]! + 1];
  else if (Number.isFinite(canvas.minX)) viewBox = [canvas.minX, canvas.minY, canvas.maxX - canvas.minX, canvas.maxY - canvas.minY];
  else return null;
  // Prefer the drawn extent when the header bounds are clearly wrong.
  if (Number.isFinite(canvas.minX) && (canvas.maxX < viewBox[0] || canvas.minX > viewBox[0] + viewBox[2])) {
    viewBox = [canvas.minX, canvas.minY, canvas.maxX - canvas.minX, canvas.maxY - canvas.minY];
  }
  const frameWidthPt = ((frame[2]! - frame[0]!) / 100) * (72 / 25.4);
  const frameHeightPt = ((frame[3]! - frame[1]!) / 100) * (72 / 25.4);
  const widthPt = frameWidthPt > 1 ? frameWidthPt : viewBox[2] * 0.75;
  const heightPt = frameHeightPt > 1 ? frameHeightPt : viewBox[3] * 0.75;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(widthPt)}pt" height="${fmt(heightPt)}pt" viewBox="${viewBox.map(fmt).join(" ")}">${canvas.parts.join("")}</svg>`;
  return { svg, canvas, widthPt, heightPt };
}

// ----- WMF -------------------------------------------------------------------------

function parseWmf(data: Uint8Array): EmfResult | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 0;
  let bbox: [number, number, number, number] | null = null;
  let inch = 1440;
  if (view.byteLength > 22 && view.getUint32(0, true) === 0x9ac6cdd7) {
    bbox = [view.getInt16(6, true), view.getInt16(8, true), view.getInt16(10, true), view.getInt16(12, true)];
    inch = view.getUint16(14, true) || 1440;
    offset = 22;
  }
  if (offset + 18 > view.byteLength) return null;
  const headerWords = view.getUint16(offset + 2, true);
  offset += headerWords * 2;
  const renderer = makeRenderer();
  renderer.state.mapMode = 1;
  renderer.state.font = { ...renderer.state.font, height: -12 };
  const objects: Array<GdiObject | null> = [];
  const saved: DcState[] = [];
  let windowOrg: [number, number] | null = null;
  let windowExt: [number, number] | null = null;
  const addObject = (object: GdiObject) => {
    const free = objects.indexOf(null);
    if (free >= 0) objects[free] = object;
    else objects.push(object);
  };
  let guard = 0;
  while (offset + 6 <= view.byteLength && guard++ < 2_000_000) {
    const sizeWords = view.getUint32(offset, true);
    const fn = view.getUint16(offset + 4, true);
    if (sizeWords < 3 || offset + sizeWords * 2 > view.byteLength + 2) break;
    const p = (index: number) => view.getInt16(offset + 6 + index * 2, true);
    const pu = (index: number) => view.getUint16(offset + 6 + index * 2, true);
    const color = (index: number) => colorRef(pu(index) | (pu(index + 1) << 16));
    const state = renderer.state;
    switch (fn) {
      case 0x0000: offset = view.byteLength; continue;
      case 0x020b: windowOrg = [p(1), p(0)]; break;
      case 0x020c: windowExt = [p(1), p(0)]; break;
      case 0x0102: state.bkMode = pu(0); break;
      case 0x0106: state.polyFill = pu(0); break;
      case 0x012e: state.textAlign = pu(0); break;
      case 0x0209: state.textColor = color(0); break;
      case 0x0201: state.bkColor = color(0); break;
      case 0x0214: state.position = [p(1), p(0)]; break;
      case 0x0213: {
        const target: [number, number] = [p(1), p(0)];
        emitShape(renderer, polyPath(renderer, [state.position, target], false), false, true);
        state.position = target;
        break;
      }
      case 0x041b: emitShape(renderer, rectPath(renderer, p(3), p(2), p(1), p(0)), true, true); break;
      case 0x0418: emitShape(renderer, ellipsePath(renderer, p(3), p(2), p(1), p(0)), true, true); break;
      case 0x061c: emitShape(renderer, roundRectPath(renderer, p(5), p(4), p(3), p(2), p(1), p(0)), true, true); break;
      case 0x0817: case 0x081a: case 0x0830: {
        const kind = fn === 0x081a ? "pie" : fn === 0x0830 ? "chord" : "arc";
        emitShape(renderer, arcPath(renderer, [p(7), p(6), p(5), p(4)], [p(3), p(2)], [p(1), p(0)], kind), kind !== "arc", true);
        break;
      }
      case 0x0324: case 0x0325: {
        const count = pu(0);
        const points: Array<[number, number]> = [];
        for (let index = 0; index < count; index += 1) points.push([p(1 + index * 2), p(2 + index * 2)]);
        emitShape(renderer, polyPath(renderer, points, fn === 0x0324), fn === 0x0324, true);
        break;
      }
      case 0x0538: {
        const polygons = pu(0);
        const counts: number[] = [];
        for (let index = 0; index < polygons; index += 1) counts.push(pu(1 + index));
        let cursor = 1 + polygons;
        let d = "";
        for (const count of counts) {
          const points: Array<[number, number]> = [];
          for (let index = 0; index < count; index += 1) points.push([p(cursor + index * 2), p(cursor + index * 2 + 1)]);
          cursor += count * 2;
          d += polyPath(renderer, points, true);
        }
        emitShape(renderer, d, true, true);
        break;
      }
      case 0x02fa: addObject({ kind: "pen", pen: { style: pu(0) & 0x0f, width: Math.max(1, p(1)), color: color(3), cosmetic: p(1) <= 1 } }); break;
      case 0x02fc: addObject({ kind: "brush", brush: { style: pu(0) === 2 ? 0 : pu(0), color: color(1) } }); break;
      case 0x02fb: {
        const base = offset + 6;
        const faceBytes = data.subarray(base + 18, Math.min(base + 18 + 32, offset + sizeWords * 2));
        const zero = faceBytes.indexOf(0);
        addObject({
          kind: "font",
          font: {
            height: p(0),
            escapement: p(2),
            weight: p(4),
            italic: data[base + 10] !== 0,
            underline: data[base + 11] !== 0,
            strike: data[base + 12] !== 0,
            face: new TextDecoder("windows-1252").decode(zero >= 0 ? faceBytes.subarray(0, zero) : faceBytes) || "Arial",
          },
        });
        break;
      }
      case 0x00f7: case 0x06ff: case 0x01f9: addObject({ kind: "other" }); break;
      case 0x0142: addObject({ kind: "brush", brush: { style: 0, color: "#808080" } }); break;
      case 0x012d: selectObject(renderer, objects[pu(0)]); break;
      case 0x01f0: if (pu(0) < objects.length) objects[pu(0)] = null; break;
      case 0x001e: saved.push(cloneState(state)); break;
      case 0x0127: {
        const relative = p(0);
        let restored: DcState | undefined;
        for (let count = 0; count < Math.abs(relative || 1); count += 1) restored = saved.pop();
        if (restored) renderer.state = restored;
        break;
      }
      case 0x0416: { // INTERSECTCLIPRECT
        const [x1, y1] = renderer.map(p(3), p(2));
        const [x2, y2] = renderer.map(p(1), p(0));
        state.clip = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
        break;
      }
      case 0x0521: { // TEXTOUT
        const count = pu(0);
        const textStart = offset + 8;
        const text = new TextDecoder("windows-1252").decode(data.subarray(textStart, textStart + count));
        const after = 1 + Math.ceil(count / 2);
        drawText(renderer, p(after + 1), p(after), text, null);
        break;
      }
      case 0x0a32: { // EXTTEXTOUT
        const y = p(0);
        const x = p(1);
        const count = pu(2);
        const options = pu(3);
        let cursor = offset + 6 + 8 + ((options & 0x6) !== 0 ? 8 : 0);
        const text = new TextDecoder("windows-1252").decode(data.subarray(cursor, cursor + count));
        cursor += count + (count % 2);
        const dx: number[] = [];
        for (let index = 0; index < count && cursor + 2 <= offset + sizeWords * 2; index += 1, cursor += 2) dx.push(view.getInt16(cursor, true));
        drawText(renderer, x, y, text, dx.length === count ? dx : null);
        break;
      }
      case 0x0b41: case 0x0f43: { // DIBSTRETCHBLT / STRETCHDIB
        const recordEnd = offset + sizeWords * 2;
        const words = fn === 0x0f43 ? 11 : 10;
        const info = offset + 6 + words * 2;
        const destH = p(words - 4);
        const destW = p(words - 3);
        const destY = p(words - 2);
        const destX = p(words - 1);
        if (info + 40 <= recordEnd) {
          const headerSize = view.getUint32(info, true);
          const bitCount = view.getUint16(info + 14, true);
          const colors = view.getUint32(info + 32, true) || (bitCount <= 8 ? 1 << bitCount : 0);
          const bits = info + headerSize + colors * 4;
          const bitmap = dibToPng(view, info, headerSize + colors * 4, bits, recordEnd - bits);
          if (bitmap) drawBitmap(renderer, destX, destY, destW, destH, bitmap.png);
        }
        break;
      }
      case 0x0940: { // DIBBITBLT
        const recordEnd = offset + sizeWords * 2;
        const info = offset + 6 + 8 * 2;
        if (info + 40 <= recordEnd) {
          const headerSize = view.getUint32(info, true);
          const bitCount = view.getUint16(info + 14, true);
          const colors = view.getUint32(info + 32, true) || (bitCount <= 8 ? 1 << bitCount : 0);
          const bits = info + headerSize + colors * 4;
          const bitmap = dibToPng(view, info, headerSize + colors * 4, bits, recordEnd - bits);
          if (bitmap) drawBitmap(renderer, p(7), p(6), p(5), p(4), bitmap.png);
        }
        break;
      }
      default:
        break;
    }
    offset += sizeWords * 2;
  }
  renderer.canvas.close();
  const canvas = renderer.canvas;
  let viewBox: [number, number, number, number] | null = null;
  if (windowOrg && windowExt && windowExt[0] !== 0 && windowExt[1] !== 0) {
    viewBox = [Math.min(windowOrg[0], windowOrg[0] + windowExt[0]), Math.min(windowOrg[1], windowOrg[1] + windowExt[1]), Math.abs(windowExt[0]), Math.abs(windowExt[1])];
  } else if (bbox) viewBox = [bbox[0], bbox[1], bbox[2] - bbox[0], bbox[3] - bbox[1]];
  else if (Number.isFinite(canvas.minX)) viewBox = [canvas.minX, canvas.minY, canvas.maxX - canvas.minX, canvas.maxY - canvas.minY];
  if (!viewBox || viewBox[2] <= 0 || viewBox[3] <= 0) return null;
  const widthPt = bbox ? ((bbox[2] - bbox[0]) / inch) * 72 : viewBox[2] * 0.75;
  const heightPt = bbox ? ((bbox[3] - bbox[1]) / inch) * 72 : viewBox[3] * 0.75;
  const flipX = windowExt && windowExt[0] < 0;
  const flipY = windowExt && windowExt[1] < 0;
  const content = canvas.parts.join("");
  const wrapped = flipX || flipY
    ? `<g transform="translate(${flipX ? fmt(viewBox[0] * 2 + viewBox[2]) : 0} ${flipY ? fmt(viewBox[1] * 2 + viewBox[3]) : 0}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1})">${content}</g>`
    : content;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(widthPt)}pt" height="${fmt(heightPt)}pt" viewBox="${viewBox.map(fmt).join(" ")}" preserveAspectRatio="none">${wrapped}</svg>`;
  return { svg, canvas, widthPt, heightPt };
}

// ----- entry -----------------------------------------------------------------------

function finish(result: EmfResult | null): ConvertedImage | null {
  if (!result || result.canvas.drawingOps === 0) return null;
  // A metafile that is only one bitmap is just a picture: return it as such.
  if (result.canvas.drawingOps === 1 && result.canvas.bitmapOps.length === 1) {
    const png = result.canvas.bitmapOps[0]!.png;
    return { data: png, mediaType: png[0] === 0xff ? "image/jpeg" : "image/png" };
  }
  return { data: new TextEncoder().encode(result.svg), mediaType: "image/svg+xml" };
}

export function convertMetafile(data: Uint8Array): ConvertedImage | null {
  try {
    if (data[0] === 0x01 && data[1] === 0x00 && data[2] === 0x00 && data[3] === 0x00) return finish(parseEmf(data));
    return finish(parseWmf(data));
  } catch {
    return null;
  }
}

// ----- TIFF ------------------------------------------------------------------------

function lzwDecode(input: Uint8Array, expected: number): Uint8Array {
  const output = new Uint8Array(expected);
  let outPos = 0;
  let bitPos = 0;
  const dictionary: Uint8Array[] = [];
  const reset = () => {
    dictionary.length = 0;
    for (let index = 0; index < 256; index += 1) dictionary.push(new Uint8Array([index]));
    dictionary.push(new Uint8Array(0), new Uint8Array(0));
  };
  reset();
  let codeLength = 9;
  let previous: Uint8Array | null = null;
  const readCode = () => {
    let code = 0;
    for (let index = 0; index < codeLength; index += 1) {
      const byte = input[(bitPos + index) >> 3] ?? 0;
      code = (code << 1) | ((byte >> (7 - ((bitPos + index) & 7))) & 1);
    }
    bitPos += codeLength;
    return code;
  };
  while (bitPos + codeLength <= input.length * 8 && outPos < expected) {
    const code = readCode();
    if (code === 257) break;
    if (code === 256) {
      reset();
      codeLength = 9;
      previous = null;
      continue;
    }
    let entry: Uint8Array;
    if (code < dictionary.length) entry = dictionary[code]!;
    else if (previous) entry = new Uint8Array([...previous, previous[0]!]);
    else break;
    output.set(entry.subarray(0, expected - outPos), outPos);
    outPos += entry.length;
    if (previous) dictionary.push(new Uint8Array([...previous, entry[0]!]));
    previous = entry;
    if (dictionary.length + 1 >= 1 << codeLength && codeLength < 12) codeLength += 1;
  }
  return output;
}

function packBitsDecode(input: Uint8Array, expected: number): Uint8Array {
  const output = new Uint8Array(expected);
  let inPos = 0;
  let outPos = 0;
  while (inPos < input.length && outPos < expected) {
    const header = (input[inPos++]! << 24) >> 24;
    if (header >= 0) {
      const count = header + 1;
      output.set(input.subarray(inPos, inPos + count).subarray(0, expected - outPos), outPos);
      inPos += count;
      outPos += count;
    } else if (header !== -128) {
      const count = 1 - header;
      output.fill(input[inPos++] ?? 0, outPos, Math.min(expected, outPos + count));
      outPos += count;
    }
  }
  return output;
}

export function convertTiff(data: Uint8Array): ConvertedImage | null {
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const little = data[0] === 0x49;
    const u16 = (offset: number) => view.getUint16(offset, little);
    const u32 = (offset: number) => view.getUint32(offset, little);
    const ifd = u32(4);
    const entries = u16(ifd);
    const tags = new Map<number, number[]>();
    for (let index = 0; index < entries; index += 1) {
      const entry = ifd + 2 + index * 12;
      const tag = u16(entry);
      const type = u16(entry + 2);
      const count = u32(entry + 4);
      const size = type === 3 ? 2 : type === 4 ? 4 : 1;
      const valueOffset = count * size > 4 ? u32(entry + 8) : entry + 8;
      const values: number[] = [];
      for (let item = 0; item < Math.min(count, 100000); item += 1) {
        values.push(type === 3 ? u16(valueOffset + item * 2) : type === 4 ? u32(valueOffset + item * 4) : view.getUint8(valueOffset + item));
      }
      tags.set(tag, values);
    }
    const width = tags.get(256)?.[0] ?? 0;
    const height = tags.get(257)?.[0] ?? 0;
    const bits = tags.get(258)?.[0] ?? 1;
    const compression = tags.get(259)?.[0] ?? 1;
    const photometric = tags.get(262)?.[0] ?? 1;
    const samples = tags.get(277)?.[0] ?? 1;
    const rowsPerStrip = tags.get(278)?.[0] ?? height;
    const offsets = tags.get(273) ?? [];
    const counts = tags.get(279) ?? [];
    const colorMap = tags.get(320);
    const predictor = tags.get(317)?.[0] ?? 1;
    if (!width || !height || width * height > 40_000_000) return null;
    if (![1, 5, 32773].includes(compression)) return null;
    if (bits !== 1 && bits !== 8) return null;
    const rowBytes = Math.ceil((width * bits * samples) / 8);
    const raw = new Uint8Array(rowBytes * height);
    let written = 0;
    offsets.forEach((stripOffset, index) => {
      const stripRows = Math.min(rowsPerStrip, height - index * rowsPerStrip);
      const expected = stripRows * rowBytes;
      const input = data.subarray(stripOffset, stripOffset + (counts[index] ?? 0));
      const decoded = compression === 5 ? lzwDecode(input, expected) : compression === 32773 ? packBitsDecode(input, expected) : input.subarray(0, expected);
      raw.set(decoded.subarray(0, Math.min(expected, raw.length - written)), written);
      written += expected;
    });
    if (predictor === 2 && bits === 8) {
      for (let row = 0; row < height; row += 1) {
        for (let x = samples; x < rowBytes; x += 1) raw[row * rowBytes + x] = (raw[row * rowBytes + x]! + raw[row * rowBytes + x - samples]!) & 0xff;
      }
    }
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const out = (y * width + x) * 4;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 255;
        if (bits === 1) {
          const bit = (raw[y * rowBytes + (x >> 3)]! >> (7 - (x & 7))) & 1;
          const white = photometric === 0 ? bit === 0 : bit === 1;
          r = g = b = white ? 255 : 0;
        } else if (photometric === 3 && colorMap) {
          const index = raw[y * rowBytes + x]!;
          const third = colorMap.length / 3;
          r = (colorMap[index] ?? 0) >> 8;
          g = (colorMap[third + index] ?? 0) >> 8;
          b = (colorMap[2 * third + index] ?? 0) >> 8;
        } else if (samples >= 3) {
          const base = y * rowBytes + x * samples;
          r = raw[base]!;
          g = raw[base + 1]!;
          b = raw[base + 2]!;
          if (samples === 4) a = raw[base + 3]!;
        } else {
          const value = raw[y * rowBytes + x * samples]!;
          r = g = b = photometric === 0 ? 255 - value : value;
        }
        rgba[out] = r;
        rgba[out + 1] = g;
        rgba[out + 2] = b;
        rgba[out + 3] = a;
      }
    }
    return { data: encodePng(width, height, rgba), mediaType: "image/png" };
  } catch {
    return null;
  }
}
