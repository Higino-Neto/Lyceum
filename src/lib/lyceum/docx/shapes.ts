import type { RenderScope } from "./context";
import { chainParaProps, chainRunProps, mergePara, mergeRun, parseParaProps, parseRunProps, type ParaProps, type RunProps } from "./styles";
import { resolveDrawingColor } from "./theme";
import { emuToPt } from "./units";
import { attr, child, children, descendants, escapeHtml, firstDescendant, numAttr, path, val } from "./xml";
import { fontStack } from "./css";

/**
 * DrawingML shapes → SVG: preset geometries (the ones Word's Insert ▸ Shapes
 * gallery and flowcharts use), custom geometry paths, fills (solid, gradient,
 * picture), outlines with dashes and arrowheads, rotation/flip, and the text
 * inside shapes laid out as wrapped SVG text. Groups, drawing canvases and
 * SmartArt (from its pre-rendered drawing part) go through the same code.
 */

export interface ShapeItem {
  kind: "shape" | "picture" | "frame";
  element: Element;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  imageSrc?: string;
}

const f = (value: number) => (Number.isFinite(value) ? String(Math.round(value * 100) / 100) : "0");

// ----- geometry ------------------------------------------------------------------

interface Geometry {
  /** Filled + stroked outline. */
  d: string;
  /** Extra stroked-only detail lines (cube edges, can top, document wave...). */
  detail?: string;
  /** Open paths (lines, arcs, brackets) are never filled. */
  open?: boolean;
  /** Text rectangle inside the shape, relative to its box. */
  text?: [number, number, number, number];
}

function adjustments(element: Element | undefined): Map<string, number> {
  const values = new Map<string, number>();
  for (const guide of children(child(element, "avLst"), "gd")) {
    const formula = attr(guide, "fmla") ?? "";
    const match = /^val\s+(-?\d+)/.exec(formula);
    const name = attr(guide, "name");
    if (match && name) values.set(name, Number(match[1]));
  }
  return values;
}

function rectPath(x: number, y: number, w: number, h: number) {
  return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
}

function polygon(points: Array<[number, number]>) {
  return `M${points.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`;
}

function ellipse(cx: number, cy: number, rx: number, ry: number) {
  return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
}

function roundRect(w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  if (radius === 0) return rectPath(0, 0, w, h);
  return `M${f(radius)} 0H${f(w - radius)}A${f(radius)} ${f(radius)} 0 0 1 ${f(w)} ${f(radius)}V${f(h - radius)}A${f(radius)} ${f(radius)} 0 0 1 ${f(w - radius)} ${f(h)}H${f(radius)}A${f(radius)} ${f(radius)} 0 0 1 0 ${f(h - radius)}V${f(radius)}A${f(radius)} ${f(radius)} 0 0 1 ${f(radius)} 0Z`;
}

function star(points: number, w: number, h: number, innerRatio: number) {
  const cx = w / 2;
  const cy = h / 2;
  const coordinates: Array<[number, number]> = [];
  for (let index = 0; index < points * 2; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / points;
    const ratio = index % 2 === 0 ? 1 : innerRatio;
    coordinates.push([cx + (w / 2) * ratio * Math.cos(angle), cy + (h / 2) * ratio * Math.sin(angle)]);
  }
  return polygon(coordinates);
}

function regular(sides: number, w: number, h: number, rotation = -Math.PI / 2) {
  const coordinates: Array<[number, number]> = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = rotation + (index * 2 * Math.PI) / sides;
    coordinates.push([w / 2 + (w / 2) * Math.cos(angle), h / 2 + (h / 2) * Math.sin(angle)]);
  }
  return polygon(coordinates);
}

function presetGeometry(name: string, w: number, h: number, adj: Map<string, number>): Geometry {
  const ss = Math.min(w, h);
  const a = (key: string, fallback: number) => (adj.get(key) ?? fallback) / 100000;
  const full: [number, number, number, number] = [0, 0, w, h];
  switch (name) {
    case "rect":
    case "flowChartProcess":
    case "textBox":
    case "frame":
      return name === "frame"
        ? { d: `${rectPath(0, 0, w, h)}${rectPath(ss * a("adj1", 12500), ss * a("adj1", 12500), w - 2 * ss * a("adj1", 12500), h - 2 * ss * a("adj1", 12500))}`, text: full }
        : { d: rectPath(0, 0, w, h), text: full };
    case "roundRect":
    case "flowChartAlternateProcess":
      return { d: roundRect(w, h, ss * a("adj", 16667)), text: full };
    case "snip1Rect": {
      const s = ss * a("adj", 16667);
      return { d: polygon([[0, 0], [w - s, 0], [w, s], [w, h], [0, h]]), text: full };
    }
    case "snip2SameRect": {
      const s = ss * a("adj1", 16667);
      return { d: polygon([[s, 0], [w - s, 0], [w, s], [w, h], [0, h], [0, s]]), text: full };
    }
    case "round1Rect": {
      const r = ss * a("adj", 16667);
      return { d: `M0 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w)} ${f(r)}V${f(h)}H0Z`, text: full };
    }
    case "round2SameRect": {
      const r = ss * a("adj1", 16667);
      return { d: `M${f(r)} 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w)} ${f(r)}V${f(h)}H0V${f(r)}A${f(r)} ${f(r)} 0 0 1 ${f(r)} 0Z`, text: full };
    }
    case "ellipse":
    case "flowChartConnector":
      return { d: ellipse(w / 2, h / 2, w / 2, h / 2), text: [w * 0.146, h * 0.146, w * 0.854, h * 0.854] };
    case "triangle":
    case "flowChartExtract":
      return { d: polygon([[w * a("adj", 50000), 0], [w, h], [0, h]]), text: [w * 0.25, h * 0.5, w * 0.75, h] };
    case "flowChartMerge":
      return { d: polygon([[0, 0], [w, 0], [w / 2, h]]), text: [w * 0.25, 0, w * 0.75, h * 0.5] };
    case "rtTriangle":
      return { d: polygon([[0, 0], [w, h], [0, h]]), text: [0, h * 0.5, w * 0.5, h] };
    case "diamond":
    case "flowChartDecision":
      return { d: polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), text: [w / 4, h / 4, w * 0.75, h * 0.75] };
    case "parallelogram":
    case "flowChartInputOutput": {
      const s = name === "parallelogram" ? ss * a("adj", 25000) : w / 5;
      return { d: polygon([[s, 0], [w, 0], [w - s, h], [0, h]]), text: [s, 0, w - s, h] };
    }
    case "trapezoid":
    case "flowChartManualOperation": {
      const s = name === "trapezoid" ? ss * a("adj", 25000) : w / 5;
      return name === "trapezoid"
        ? { d: polygon([[s, 0], [w - s, 0], [w, h], [0, h]]), text: [s, 0, w - s, h] }
        : { d: polygon([[0, 0], [w, 0], [w - s, h], [s, h]]), text: [s, 0, w - s, h] };
    }
    case "pentagon":
    case "homePlate": {
      if (name === "pentagon") return { d: regular(5, w, h), text: [w * 0.2, h * 0.25, w * 0.8, h] };
      const s = ss * a("adj", 50000);
      return { d: polygon([[0, 0], [w - s, 0], [w, h / 2], [w - s, h], [0, h]]), text: [0, 0, w - s / 2, h] };
    }
    case "chevron": {
      const s = ss * a("adj", 50000);
      return { d: polygon([[0, 0], [w - s, 0], [w, h / 2], [w - s, h], [0, h], [s, h / 2]]), text: [s, 0, w - s, h] };
    }
    case "hexagon":
    case "flowChartPreparation": {
      const s = name === "hexagon" ? ss * a("adj", 25000) : w / 5;
      return { d: polygon([[s, 0], [w - s, 0], [w, h / 2], [w - s, h], [s, h], [0, h / 2]]), text: [s, 0, w - s, h] };
    }
    case "heptagon":
      return { d: regular(7, w, h), text: full };
    case "octagon": {
      const s = ss * a("adj", 29289);
      return { d: polygon([[s, 0], [w - s, 0], [w, s], [w, h - s], [w - s, h], [s, h], [0, h - s], [0, s]]), text: [s / 2, s / 2, w - s / 2, h - s / 2] };
    }
    case "decagon":
      return { d: regular(10, w, h, 0), text: full };
    case "dodecagon":
      return { d: regular(12, w, h, 0), text: full };
    case "plus":
    case "flowChartOr": {
      if (name === "flowChartOr") return { d: ellipse(w / 2, h / 2, w / 2, h / 2), detail: `M${f(w / 2)} 0V${f(h)}M0 ${f(h / 2)}H${f(w)}` };
      const s = ss * a("adj", 25000);
      return { d: polygon([[s, 0], [w - s, 0], [w - s, s], [w, s], [w, h - s], [w - s, h - s], [w - s, h], [s, h], [s, h - s], [0, h - s], [0, s], [s, s]]), text: [s, s, w - s, h - s] };
    }
    case "flowChartSummingJunction": {
      const dx = (w / 2) * Math.SQRT1_2;
      const dy = (h / 2) * Math.SQRT1_2;
      return { d: ellipse(w / 2, h / 2, w / 2, h / 2), detail: `M${f(w / 2 - dx)} ${f(h / 2 - dy)}L${f(w / 2 + dx)} ${f(h / 2 + dy)}M${f(w / 2 + dx)} ${f(h / 2 - dy)}L${f(w / 2 - dx)} ${f(h / 2 + dy)}` };
    }
    case "star4": return { d: star(4, w, h, a("adj", 12500) * 2), text: [w * 0.3, h * 0.3, w * 0.7, h * 0.7] };
    case "star5": return { d: star(5, w, h, 0.382), text: [w * 0.3, h * 0.35, w * 0.7, h * 0.75] };
    case "star6": return { d: star(6, w, h, 0.577), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
    case "star7": return { d: star(7, w, h, 0.5), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
    case "star8": return { d: star(8, w, h, a("adj", 38250) * 2), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
    case "star10": return { d: star(10, w, h, 0.65), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
    case "star12": return { d: star(12, w, h, a("adj", 37500) * 2), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
    case "star16": return { d: star(16, w, h, 0.75), text: [w * 0.2, h * 0.2, w * 0.8, h * 0.8] };
    case "star24": return { d: star(24, w, h, 0.75), text: [w * 0.2, h * 0.2, w * 0.8, h * 0.8] };
    case "star32": return { d: star(32, w, h, 0.75), text: [w * 0.2, h * 0.2, w * 0.8, h * 0.8] };
    case "irregularSeal1":
    case "irregularSeal2":
      return { d: star(12, w, h, 0.62), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
    case "rightArrow":
    case "leftArrow":
    case "notchedRightArrow": {
      const shaft = h * a("adj1", 50000);
      const head = Math.min(w, ss * a("adj2", 50000));
      const top = (h - shaft) / 2;
      const notch = name === "notchedRightArrow" ? (h / 2) * (head / (h / 2)) * 0.5 : 0;
      const points: Array<[number, number]> = [[0, top], [w - head, top], [w - head, 0], [w, h / 2], [w - head, h], [w - head, top + shaft], [0, top + shaft]];
      if (notch) points.push([notch, h / 2]);
      const mirrored = name === "leftArrow" ? points.map(([x, y]) => [w - x, y] as [number, number]) : points;
      return { d: polygon(mirrored), text: name === "leftArrow" ? [head, top, w, top + shaft] : [0, top, w - head, top + shaft] };
    }
    case "upArrow":
    case "downArrow": {
      const shaft = w * a("adj1", 50000);
      const head = Math.min(h, ss * a("adj2", 50000));
      const left = (w - shaft) / 2;
      const points: Array<[number, number]> = [[left, h], [left, head], [0, head], [w / 2, 0], [w, head], [left + shaft, head], [left + shaft, h]];
      const mirrored = name === "downArrow" ? points.map(([x, y]) => [x, h - y] as [number, number]) : points;
      return { d: polygon(mirrored), text: [left, 0, left + shaft, h] };
    }
    case "leftRightArrow": {
      const shaft = h * a("adj1", 50000);
      const head = Math.min(w / 2, ss * a("adj2", 50000));
      const top = (h - shaft) / 2;
      return { d: polygon([[0, h / 2], [head, 0], [head, top], [w - head, top], [w - head, 0], [w, h / 2], [w - head, h], [w - head, top + shaft], [head, top + shaft], [head, h]]), text: [head, top, w - head, top + shaft] };
    }
    case "upDownArrow": {
      const shaft = w * a("adj1", 50000);
      const head = Math.min(h / 2, ss * a("adj2", 50000));
      const left = (w - shaft) / 2;
      return { d: polygon([[w / 2, 0], [w, head], [left + shaft, head], [left + shaft, h - head], [w, h - head], [w / 2, h], [0, h - head], [left, h - head], [left, head], [0, head]]), text: [left, head, left + shaft, h - head] };
    }
    case "flowChartTerminator":
      return { d: roundRect(w, h, Math.min(w, h) / 2), text: [w * 0.1, 0, w * 0.9, h] };
    case "flowChartDocument": {
      const wave = h * 0.17;
      return { d: `M0 0H${f(w)}V${f(h - wave)}C${f(w * 0.75)} ${f(h - wave * 2)} ${f(w * 0.5)} ${f(h - wave * 0.2)} ${f(w * 0.25)} ${f(h)}C${f(w * 0.12)} ${f(h + wave * 0.2)} 0 ${f(h - wave * 0.4)} 0 ${f(h - wave * 0.6)}Z`, text: [0, 0, w, h - wave] };
    }
    case "flowChartMultidocument": {
      const step = Math.min(w, h) * 0.1;
      const wave = h * 0.15;
      const page = (x: number, y: number, pw: number, ph: number) => `M${f(x)} ${f(y)}H${f(x + pw)}V${f(y + ph - wave)}C${f(x + pw * 0.75)} ${f(y + ph - wave * 2)} ${f(x + pw * 0.5)} ${f(y + ph)} ${f(x)} ${f(y + ph - wave * 0.6)}Z`;
      return { d: `${page(step * 2, 0, w - step * 2, h - step * 2)}${page(step, step, w - step * 2, h - step * 2)}${page(0, step * 2, w - step * 2, h - step * 2)}`, text: [0, step * 2, w - step * 2, h - wave] };
    }
    case "flowChartPredefinedProcess":
      return { d: rectPath(0, 0, w, h), detail: `M${f(w / 8)} 0V${f(h)}M${f((w * 7) / 8)} 0V${f(h)}`, text: [w / 8, 0, (w * 7) / 8, h] };
    case "flowChartInternalStorage":
      return { d: rectPath(0, 0, w, h), detail: `M${f(w / 8)} 0V${f(h)}M0 ${f(h / 8)}H${f(w)}`, text: [w / 8, h / 8, w, h] };
    case "flowChartManualInput":
      return { d: polygon([[0, h / 5], [w, 0], [w, h], [0, h]]), text: [0, h / 5, w, h] };
    case "flowChartOffpageConnector":
      return { d: polygon([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]), text: [0, 0, w, h * 0.8] };
    case "flowChartPunchedCard":
      return { d: polygon([[w / 5, 0], [w, 0], [w, h], [0, h], [0, h / 5]]), text: [0, h / 5, w, h] };
    case "flowChartPunchedTape":
    case "wave": {
      const wave = h * 0.1;
      return { d: `M0 ${f(wave)}C${f(w * 0.25)} ${f(-wave)} ${f(w * 0.25)} ${f(wave * 3)} ${f(w / 2)} ${f(wave)}S${f(w * 0.75)} ${f(-wave)} ${f(w)} ${f(wave)}V${f(h - wave)}C${f(w * 0.75)} ${f(h + wave)} ${f(w * 0.75)} ${f(h - wave * 3)} ${f(w / 2)} ${f(h - wave)}S${f(w * 0.25)} ${f(h + wave)} 0 ${f(h - wave)}Z`, text: [0, wave * 2, w, h - wave * 2] };
    }
    case "flowChartSort":
      return { d: polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), detail: `M0 ${f(h / 2)}H${f(w)}` };
    case "flowChartCollate":
      return { d: `M0 0H${f(w)}L0 ${f(h)}H${f(w)}Z` };
    case "flowChartDelay":
      return { d: `M0 0H${f(w / 2)}A${f(w / 2)} ${f(h / 2)} 0 0 1 ${f(w / 2)} ${f(h)}H0Z`, text: [0, h * 0.15, w * 0.85, h * 0.85] };
    case "flowChartDisplay":
      return { d: `M0 ${f(h / 2)}L${f(w / 6)} 0H${f((w * 5) / 6)}A${f(w / 6)} ${f(h / 2)} 0 0 1 ${f((w * 5) / 6)} ${f(h)}H${f(w / 6)}Z`, text: [w / 6, 0, (w * 5) / 6, h] };
    case "flowChartOnlineStorage":
      return { d: `M${f(w / 6)} 0H${f(w)}A${f(w / 6)} ${f(h / 2)} 0 0 0 ${f(w)} ${f(h)}H${f(w / 6)}A${f(w / 6)} ${f(h / 2)} 0 0 1 ${f(w / 6)} 0Z`, text: [w / 6, 0, (w * 5) / 6, h] };
    case "flowChartMagneticDisk":
    case "can": {
      const ry = name === "can" ? ss * a("adj", 25000) / 2 : h / 6;
      return {
        d: `M0 ${f(ry)}A${f(w / 2)} ${f(ry)} 0 0 1 ${f(w)} ${f(ry)}V${f(h - ry)}A${f(w / 2)} ${f(ry)} 0 0 1 0 ${f(h - ry)}Z`,
        detail: `M0 ${f(ry)}A${f(w / 2)} ${f(ry)} 0 0 0 ${f(w)} ${f(ry)}`,
        text: [0, ry * 2, w, h - ry],
      };
    }
    case "flowChartMagneticDrum": {
      const rx = w / 6;
      return { d: `M${f(rx)} 0H${f(w - rx)}A${f(rx)} ${f(h / 2)} 0 0 1 ${f(w - rx)} ${f(h)}H${f(rx)}A${f(rx)} ${f(h / 2)} 0 0 1 ${f(rx)} 0Z`, detail: `M${f(w - rx)} 0A${f(rx)} ${f(h / 2)} 0 0 0 ${f(w - rx)} ${f(h)}`, text: [rx, 0, w - rx * 2, h] };
    }
    case "flowChartMagneticTape":
      return { d: `${ellipse(w / 2, h / 2, w / 2, h / 2)}`, detail: `M${f(w / 2)} ${f(h)}H${f(w)}V${f(h * 0.85)}`, text: [w * 0.15, h * 0.15, w * 0.85, h * 0.85] };
    case "cube": {
      const s = ss * a("adj", 25000);
      return {
        d: polygon([[0, s], [s, 0], [w, 0], [w, h - s], [w - s, h], [0, h]]),
        detail: `M0 ${f(s)}H${f(w - s)}L${f(w)} 0M${f(w - s)} ${f(s)}V${f(h)}`,
        text: [0, s, w - s, h],
      };
    }
    case "bevel": {
      const s = ss * a("adj", 12500);
      return { d: rectPath(0, 0, w, h), detail: `${rectPath(s, s, w - 2 * s, h - 2 * s)}M0 0L${f(s)} ${f(s)}M${f(w)} 0L${f(w - s)} ${f(s)}M${f(w)} ${f(h)}L${f(w - s)} ${f(h - s)}M0 ${f(h)}L${f(s)} ${f(h - s)}`, text: [s, s, w - s, h - s] };
    }
    case "donut": {
      const s = ss * a("adj", 25000);
      return { d: `${ellipse(w / 2, h / 2, w / 2, h / 2)}${ellipse(w / 2, h / 2, w / 2 - s, h / 2 - s)}` };
    }
    case "noSmoking": {
      const s = ss * a("adj", 18750);
      return { d: `${ellipse(w / 2, h / 2, w / 2, h / 2)}${ellipse(w / 2, h / 2, w / 2 - s, h / 2 - s)}`, detail: `M${f(w * 0.2)} ${f(h * 0.2)}L${f(w * 0.8)} ${f(h * 0.8)}` };
    }
    case "heart":
      return { d: `M${f(w / 2)} ${f(h / 4)}C${f(w / 2)} 0 0 0 0 ${f(h / 4)}C0 ${f(h / 2)} ${f(w / 2)} ${f(h * 0.75)} ${f(w / 2)} ${f(h)}C${f(w / 2)} ${f(h * 0.75)} ${f(w)} ${f(h / 2)} ${f(w)} ${f(h / 4)}C${f(w)} 0 ${f(w / 2)} 0 ${f(w / 2)} ${f(h / 4)}Z`, text: [w / 4, h / 4, w * 0.75, h * 0.7] };
    case "cloud":
    case "cloudCallout": {
      const bumps: Array<[number, number, number]> = [[0.25, 0.3, 0.22], [0.5, 0.2, 0.25], [0.75, 0.3, 0.22], [0.82, 0.6, 0.2], [0.6, 0.78, 0.22], [0.35, 0.78, 0.22], [0.15, 0.58, 0.2]];
      return { d: bumps.map(([cx, cy, r]) => ellipse(cx * w, cy * h, r * w, r * h * 1.1)).join(""), text: [w * 0.15, h * 0.2, w * 0.85, h * 0.8] };
    }
    case "sun": {
      const rays: string[] = [];
      for (let index = 0; index < 8; index += 1) {
        const angle = (index * Math.PI) / 4;
        rays.push(`M${f(w / 2 + (w / 2) * 0.62 * Math.cos(angle))} ${f(h / 2 + (h / 2) * 0.62 * Math.sin(angle))}L${f(w / 2 + (w / 2) * Math.cos(angle))} ${f(h / 2 + (h / 2) * Math.sin(angle))}`);
      }
      return { d: ellipse(w / 2, h / 2, w * 0.28, h * 0.28), detail: rays.join("") };
    }
    case "moon": {
      const s = w * a("adj", 50000);
      return { d: `M${f(w)} 0A${f(w)} ${f(h / 2)} 0 0 0 ${f(w)} ${f(h)}A${f(w - s)} ${f(h / 2)} 0 0 1 ${f(w)} 0Z` };
    }
    case "smileyFace":
      return { d: ellipse(w / 2, h / 2, w / 2, h / 2), detail: `${ellipse(w * 0.35, h * 0.38, w * 0.05, h * 0.05)}${ellipse(w * 0.65, h * 0.38, w * 0.05, h * 0.05)}M${f(w * 0.28)} ${f(h * 0.65)}Q${f(w / 2)} ${f(h * 0.85)} ${f(w * 0.72)} ${f(h * 0.65)}` };
    case "lightningBolt":
      return { d: polygon([[w * 0.39, 0], [w * 0.62, h * 0.33], [w * 0.52, h * 0.38], [w * 0.8, h * 0.66], [w * 0.7, h * 0.7], [w, h], [w * 0.38, h * 0.76], [w * 0.5, h * 0.71], [w * 0.15, h * 0.47], [w * 0.29, h * 0.41], [0, h * 0.2]]) };
    case "plaque": {
      const r = ss * a("adj", 16667);
      return { d: `M${f(r)} 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 0 ${f(w)} ${f(r)}V${f(h - r)}A${f(r)} ${f(r)} 0 0 0 ${f(w - r)} ${f(h)}H${f(r)}A${f(r)} ${f(r)} 0 0 0 0 ${f(h - r)}V${f(r)}A${f(r)} ${f(r)} 0 0 0 ${f(r)} 0Z`, text: [r, r, w - r, h - r] };
    }
    case "foldedCorner": {
      const s = ss * a("adj", 16667);
      return { d: polygon([[0, 0], [w, 0], [w, h - s], [w - s, h], [0, h]]), detail: `M${f(w - s)} ${f(h)}L${f(w - s * 0.8)} ${f(h - s * 0.8)}L${f(w)} ${f(h - s)}`, text: [0, 0, w, h - s] };
    }
    case "wedgeRectCallout":
    case "wedgeRoundRectCallout":
    case "wedgeEllipseCallout":
    case "borderCallout1":
    case "callout1":
    case "accentCallout1": {
      const tipX = w / 2 + w * a("adj1", -20833);
      const tipY = h / 2 + h * a("adj2", 62500);
      const body = name === "wedgeEllipseCallout" ? ellipse(w / 2, h / 2, w / 2, h / 2) : name === "wedgeRoundRectCallout" ? roundRect(w, h, ss * 0.16667) : rectPath(0, 0, w, h);
      const baseX = Math.max(w * 0.2, Math.min(w * 0.8, tipX));
      const edgeY = tipY > h ? h : tipY < 0 ? 0 : h;
      const tail = polygon([[baseX - w * 0.08, edgeY], [tipX, tipY], [baseX + w * 0.08, edgeY]]);
      return { d: name.startsWith("wedge") ? `${body}${tail}` : body, detail: name.startsWith("wedge") ? undefined : `M${f(0)} ${f(h / 2)}L${f(tipX)} ${f(tipY)}`, text: full };
    }
    case "line":
    case "straightConnector1":
      return { d: `M0 0L${f(w)} ${f(h)}`, open: true };
    case "bentConnector2":
      return { d: `M0 0H${f(w)}V${f(h)}`, open: true };
    case "bentConnector3": {
      const x = w * a("adj1", 50000);
      return { d: `M0 0H${f(x)}V${f(h)}H${f(w)}`, open: true };
    }
    case "bentConnector4": {
      const x = w * a("adj1", 50000);
      const y = h * a("adj2", 50000);
      return { d: `M0 0H${f(x)}V${f(y)}H${f(w)}V${f(h)}`, open: true };
    }
    case "curvedConnector2":
      return { d: `M0 0C${f(w)} 0 ${f(w)} 0 ${f(w)} ${f(h)}`, open: true };
    case "curvedConnector3":
    case "curvedConnector4":
    case "curvedConnector5": {
      const x = w * a("adj1", 50000);
      return { d: `M0 0C${f(x)} 0 ${f(x)} ${f(h)} ${f(w)} ${f(h)}`, open: true };
    }
    case "arc": {
      const start = ((adj.get("adj1") ?? 16200000) / 60000) * (Math.PI / 180);
      const end = ((adj.get("adj2") ?? 0) / 60000) * (Math.PI / 180);
      let sweep = end - start;
      while (sweep <= 0) sweep += Math.PI * 2;
      const point = (angle: number) => `${f(w / 2 + (w / 2) * Math.cos(angle))} ${f(h / 2 + (h / 2) * Math.sin(angle))}`;
      return { d: `M${point(start)}A${f(w / 2)} ${f(h / 2)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${point(end)}`, open: true };
    }
    case "bracketPair":
    case "bracePair": {
      const r = ss * a("adj", 16667);
      return { d: `M${f(r)} 0Q0 0 0 ${f(r)}V${f(h - r)}Q0 ${f(h)} ${f(r)} ${f(h)}M${f(w - r)} 0Q${f(w)} 0 ${f(w)} ${f(r)}V${f(h - r)}Q${f(w)} ${f(h)} ${f(w - r)} ${f(h)}`, open: true, text: [r, 0, w - r, h] };
    }
    case "leftBracket":
      return { d: `M${f(w)} 0Q0 0 0 ${f(w)}V${f(h - w)}Q0 ${f(h)} ${f(w)} ${f(h)}`, open: true };
    case "rightBracket":
      return { d: `M0 0Q${f(w)} 0 ${f(w)} ${f(w)}V${f(h - w)}Q${f(w)} ${f(h)} 0 ${f(h)}`, open: true };
    case "leftBrace":
      return { d: `M${f(w)} 0Q${f(w / 2)} 0 ${f(w / 2)} ${f(h * 0.1)}V${f(h * 0.4)}Q${f(w / 2)} ${f(h / 2)} 0 ${f(h / 2)}Q${f(w / 2)} ${f(h / 2)} ${f(w / 2)} ${f(h * 0.6)}V${f(h * 0.9)}Q${f(w / 2)} ${f(h)} ${f(w)} ${f(h)}`, open: true };
    case "rightBrace":
      return { d: `M0 0Q${f(w / 2)} 0 ${f(w / 2)} ${f(h * 0.1)}V${f(h * 0.4)}Q${f(w / 2)} ${f(h / 2)} ${f(w)} ${f(h / 2)}Q${f(w / 2)} ${f(h / 2)} ${f(w / 2)} ${f(h * 0.6)}V${f(h * 0.9)}Q${f(w / 2)} ${f(h)} 0 ${f(h)}`, open: true };
    case "ribbon":
    case "ribbon2":
    case "verticalScroll":
    case "horizontalScroll":
    case "doubleWave":
    default:
      return { d: rectPath(0, 0, w, h), text: full };
  }
}

/** a:custGeom → path data, honouring each path's own coordinate space. */
function customGeometry(custGeom: Element, w: number, h: number): Geometry | null {
  const paths = children(child(custGeom, "pathLst"), "path");
  if (!paths.length) return null;
  let d = "";
  let open = true;
  let strokeOnly = "";
  for (const pathElement of paths) {
    const pw = numAttr(pathElement, "w") || w * 12700;
    const ph = numAttr(pathElement, "h") || h * 12700;
    const sx = w / (pw || 1);
    const sy = h / (ph || 1);
    const fill = attr(pathElement, "fill") !== "none";
    const stroke = attr(pathElement, "stroke") !== "0" && attr(pathElement, "stroke") !== "false";
    let segment = "";
    let current: [number, number] = [0, 0];
    const pt = (node: Element | undefined): [number, number] => [(numAttr(node, "x") ?? 0) * sx, (numAttr(node, "y") ?? 0) * sy];
    for (const command of children(pathElement)) {
      const points = children(command, "pt").map(pt);
      switch (command.localName) {
        case "moveTo":
          current = points[0] ?? current;
          segment += `M${f(current[0])} ${f(current[1])}`;
          break;
        case "lnTo":
          current = points[0] ?? current;
          segment += `L${f(current[0])} ${f(current[1])}`;
          break;
        case "cubicBezTo":
          if (points.length === 3) {
            segment += `C${points.map(([x, y]) => `${f(x)} ${f(y)}`).join(" ")}`;
            current = points[2]!;
          }
          break;
        case "quadBezTo":
          if (points.length === 2) {
            segment += `Q${points.map(([x, y]) => `${f(x)} ${f(y)}`).join(" ")}`;
            current = points[1]!;
          }
          break;
        case "arcTo": {
          const wr = (numAttr(command, "wR") ?? 0) * sx;
          const hr = (numAttr(command, "hR") ?? 0) * sy;
          const start = ((numAttr(command, "stAng") ?? 0) / 60000) * (Math.PI / 180);
          const sweep = ((numAttr(command, "swAng") ?? 0) / 60000) * (Math.PI / 180);
          const cx = current[0] - wr * Math.cos(start);
          const cy = current[1] - hr * Math.sin(start);
          const end: [number, number] = [cx + wr * Math.cos(start + sweep), cy + hr * Math.sin(start + sweep)];
          segment += `A${f(wr)} ${f(hr)} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${sweep > 0 ? 1 : 0} ${f(end[0])} ${f(end[1])}`;
          current = end;
          break;
        }
        case "close":
          segment += "Z";
          break;
        default:
          break;
      }
    }
    if (fill) {
      d += segment;
      open = false;
    } else if (stroke) strokeOnly += segment;
  }
  if (!d && strokeOnly) return { d: strokeOnly, open: true };
  return { d, detail: strokeOnly || undefined, open: open && !d };
}

// ----- paint ----------------------------------------------------------------------

interface Paint {
  fill: string;
  fillOpacity?: number;
  stroke: string;
  strokeWidth: number;
  dash?: string;
  head?: string;
  tail?: string;
  defs: string[];
}

let gradientCounter = 0;

function alphaOf(container: Element | undefined): number | undefined {
  const color = children(container).find((node) => /Clr$/.test(node.localName));
  const alpha = numAttr(child(color, "alpha"), "val");
  return alpha === undefined ? undefined : alpha / 100000;
}

function styleColor(scope: RenderScope, reference: Element | undefined): string | undefined {
  if (!reference || attr(reference, "idx") === "0") return undefined;
  return resolveDrawingColor(scope.ctx.theme, reference);
}

function paintFor(element: Element, scope: RenderScope, imageSrc: string | undefined, isOpen: boolean): Paint {
  const theme = scope.ctx.theme;
  const spPr = child(element, "spPr") ?? child(element, "grpSpPr");
  const style = child(element, "style");
  const paint: Paint = { fill: "none", stroke: "none", strokeWidth: 0.75, defs: [] };
  // Fill.
  if (!isOpen) {
    const solid = child(spPr, "solidFill");
    const gradient = child(spPr, "gradFill");
    if (child(spPr, "noFill")) paint.fill = "none";
    else if (solid) {
      paint.fill = resolveDrawingColor(theme, solid) ?? "none";
      paint.fillOpacity = alphaOf(solid);
    } else if (gradient) {
      const stops = children(child(gradient, "gsLst"), "gs")
        .map((stop) => ({ position: (numAttr(stop, "pos") ?? 0) / 1000, color: resolveDrawingColor(theme, stop) ?? "#FFFFFF", opacity: alphaOf(stop) }))
        .sort((left, right) => left.position - right.position);
      if (stops.length) {
        const id = `docxg${++gradientCounter}`;
        const angle = ((numAttr(child(gradient, "lin"), "ang") ?? 5400000) / 60000) * (Math.PI / 180);
        const radial = Boolean(child(gradient, "path"));
        const stopsXml = stops.map((stop) => `<stop offset="${f(stop.position)}%" stop-color="${stop.color}"${stop.opacity !== undefined ? ` stop-opacity="${f(stop.opacity)}"` : ""}/>`).join("");
        paint.defs.push(radial
          ? `<radialGradient id="${id}">${stopsXml}</radialGradient>`
          : `<linearGradient id="${id}" x1="${f(50 - 50 * Math.cos(angle))}%" y1="${f(50 - 50 * Math.sin(angle))}%" x2="${f(50 + 50 * Math.cos(angle))}%" y2="${f(50 + 50 * Math.sin(angle))}%">${stopsXml}</linearGradient>`);
        paint.fill = `url(#${id})`;
      }
    } else if (child(spPr, "blipFill") && imageSrc) {
      paint.fill = "none";
    } else if (child(spPr, "pattFill")) {
      paint.fill = resolveDrawingColor(theme, path(spPr, "pattFill", "fgClr")) ?? "#808080";
      paint.fillOpacity = 0.35;
    } else {
      const fromStyle = styleColor(scope, child(style, "fillRef"));
      if (fromStyle) paint.fill = fromStyle;
    }
  }
  // Outline.
  const line = child(spPr, "ln");
  if (child(line, "noFill")) paint.stroke = "none";
  else {
    const lineColor = resolveDrawingColor(theme, child(line, "solidFill"))
      ?? resolveDrawingColor(theme, path(line, "gradFill", "gsLst", "gs"))
      ?? styleColor(scope, child(style, "lnRef"));
    if (lineColor) paint.stroke = lineColor;
    else if (line && !child(style, "lnRef")) paint.stroke = "#000000";
  }
  const width = numAttr(line, "w");
  if (width !== undefined) paint.strokeWidth = Math.max(0.25, emuToPt(width));
  else if (style && attr(child(style, "lnRef"), "idx")) paint.strokeWidth = [0, 0.75, 1.5, 2.25][Number(attr(child(style, "lnRef"), "idx"))] ?? 0.75;
  const dash = val(line, "prstDash");
  const unit = paint.strokeWidth;
  const dashes: Record<string, number[]> = {
    dash: [4, 3], sysDash: [3, 1], dot: [1, 3], sysDot: [1, 1], dashDot: [4, 3, 1, 3], lgDash: [8, 3],
    lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1],
  };
  if (dash && dashes[dash]) paint.dash = dashes[dash]!.map((value) => f(value * unit)).join(",");
  for (const [end, key] of [["headEnd", "head"], ["tailEnd", "tail"]] as const) {
    const node = child(line, end);
    const type = attr(node, "type");
    if (!type || type === "none" || paint.stroke === "none") continue;
    const id = `docxm${++gradientCounter}`;
    const scale = { sm: 2, med: 3, lg: 5 }[attr(node, "w") ?? "med"] ?? 3;
    const shape = type === "oval"
      ? `<circle cx="5" cy="5" r="4" fill="${paint.stroke}"/>`
      : type === "diamond"
        ? `<path d="M0 5L5 0L10 5L5 10Z" fill="${paint.stroke}"/>`
        : type === "arrow"
          ? `<path d="M0 0L10 5L0 10" fill="none" stroke="${paint.stroke}" stroke-width="1.5"/>`
          : type === "stealth"
            ? `<path d="M0 0L10 5L0 10L3 5Z" fill="${paint.stroke}"/>`
            : `<path d="M0 0L10 5L0 10Z" fill="${paint.stroke}"/>`;
    paint.defs.push(`<marker id="${id}" viewBox="0 0 10 10" refX="${type === "oval" || type === "diamond" ? 5 : 9}" refY="5" markerWidth="${scale}" markerHeight="${scale}" orient="auto-start-reverse" markerUnits="strokeWidth">${shape}</marker>`);
    paint[key] = id;
  }
  return paint;
}

// ----- text ----------------------------------------------------------------------

interface TextRun {
  text: string;
  sizePt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  font: string;
}

interface TextParagraph {
  align: string;
  runs: TextRun[];
  spaceBeforePt: number;
  spaceAfterPt: number;
  bullet?: string;
}

function wordParagraphs(content: Element, scope: RenderScope, fallbackColor: string | undefined): TextParagraph[] {
  const ctx = scope.ctx;
  const result: TextParagraph[] = [];
  for (const paragraph of descendants(content, "p")) {
    const pPr = child(paragraph, "pPr");
    const styleId = val(pPr, "pStyle") ?? ctx.sheet.defaultParagraphStyle;
    const paraProps: ParaProps = mergePara(mergePara(ctx.sheet.docDefaultsPara, chainParaProps(ctx.sheet, styleId)), parseParaProps(pPr, ctx.theme));
    const paragraphRun = mergeRun(ctx.baseRun, chainRunProps(ctx.sheet, styleId));
    const runs: TextRun[] = [];
    for (const run of descendants(paragraph, "r")) {
      if (run.parentElement && run.parentElement.localName === "oMath") continue;
      const props: RunProps = mergeRun(mergeRun(paragraphRun, chainRunProps(ctx.sheet, val(child(run, "rPr"), "rStyle"))), parseRunProps(child(run, "rPr"), ctx.theme));
      if (props.hidden) continue;
      let text = "";
      for (const node of children(run)) {
        if (node.localName === "t") text += node.textContent ?? "";
        else if (node.localName === "tab") text += "  ";
        else if (node.localName === "br") text += "\n";
        else if (node.localName === "sym") text += String.fromCharCode(Number.parseInt(attr(node, "char") ?? "20", 16) & 0xffff);
      }
      if (!text) continue;
      runs.push({
        text: props.caps ? text.toUpperCase() : text,
        sizePt: props.sizePt ?? ctx.baseSizePt,
        bold: Boolean(props.bold),
        italic: Boolean(props.italic),
        underline: Boolean(props.underline && props.underline !== "none"),
        color: props.color && props.color !== "auto" ? (props.color.startsWith("#") ? props.color : `#${props.color}`) : fallbackColor ?? "#000000",
        font: fontStack(props.fontAscii ?? ctx.baseFont, ctx.fonts) ?? "sans-serif",
      });
    }
    result.push({
      align: paraProps.align === "both" || paraProps.align === "distribute" ? "left" : paraProps.align ?? "left",
      runs,
      spaceBeforePt: paraProps.spacingBeforePt ?? 0,
      spaceAfterPt: Math.min(paraProps.spacingAfterPt ?? 0, 6),
    });
  }
  return result;
}

function drawingParagraphs(txBody: Element, scope: RenderScope, fallbackColor: string | undefined): TextParagraph[] {
  const theme = scope.ctx.theme;
  const result: TextParagraph[] = [];
  const listStyleSize = numAttr(firstDescendant(child(txBody, "lstStyle"), "defRPr"), "sz");
  for (const paragraph of children(txBody, "p")) {
    const pPr = child(paragraph, "pPr");
    const defaults = child(pPr, "defRPr");
    const runs: TextRun[] = [];
    for (const run of children(paragraph)) {
      if (run.localName !== "r" && run.localName !== "fld" && run.localName !== "br") continue;
      if (run.localName === "br") {
        runs.push({ ...(runs[runs.length - 1] ?? { sizePt: 11, bold: false, italic: false, underline: false, color: fallbackColor ?? "#000000", font: "sans-serif" }), text: "\n" });
        continue;
      }
      const rPr = child(run, "rPr");
      const size = numAttr(rPr, "sz") ?? numAttr(defaults, "sz") ?? numAttr(child(paragraph, "endParaRPr"), "sz") ?? listStyleSize;
      const latin = attr(child(rPr, "latin"), "typeface") ?? attr(child(defaults, "latin"), "typeface");
      runs.push({
        text: child(run, "t")?.textContent ?? "",
        sizePt: size ? size / 100 : scope.ctx.baseSizePt,
        bold: attr(rPr, "b") === "1" || attr(defaults, "b") === "1",
        italic: attr(rPr, "i") === "1",
        underline: Boolean(attr(rPr, "u") && attr(rPr, "u") !== "none"),
        color: resolveDrawingColor(theme, child(rPr, "solidFill")) ?? resolveDrawingColor(theme, child(defaults, "solidFill")) ?? fallbackColor ?? "#000000",
        font: fontStack(latin && !latin.startsWith("+") ? latin : scope.ctx.baseFont, scope.ctx.fonts) ?? "sans-serif",
      });
    }
    const algn = attr(pPr, "algn");
    result.push({
      align: algn === "ctr" ? "center" : algn === "r" ? "right" : "left",
      runs,
      spaceBeforePt: 0,
      spaceAfterPt: 0,
      bullet: child(pPr, "buChar") ? attr(child(pPr, "buChar"), "char") : child(pPr, "buAutoNum") ? "•" : undefined,
    });
  }
  return result;
}

/** Rough advance width: good enough to wrap lines like Word does in most fonts. */
function measure(text: string, run: TextRun): number {
  let units = 0;
  for (const character of text) {
    if (/[ilI.,:;'|!]/.test(character)) units += 0.28;
    else if (/[mwMW@]/.test(character)) units += 0.85;
    else if (/[A-Z0-9]/.test(character)) units += 0.64;
    else if (/\s/.test(character)) units += 0.28;
    else if (/[\u3000-\u9FFF\uFF00-\uFFEF]/.test(character)) units += 1;
    else units += 0.5;
  }
  return units * run.sizePt * (run.bold ? 1.06 : 1);
}

function layoutText(paragraphs: TextParagraph[], box: [number, number, number, number], anchor: string, vertical: boolean): string {
  const [x1, y1, x2, y2] = box;
  const width = Math.max(4, x2 - x1);
  interface Line { pieces: Array<{ text: string; run: TextRun }>; width: number; height: number; align: string }
  const lines: Line[] = [];
  for (const paragraph of paragraphs) {
    const fallbackHeight = (paragraph.runs[0]?.sizePt ?? 11) * 1.2;
    let line: Line = { pieces: [], width: 0, height: 0, align: paragraph.align };
    const pushLine = () => {
      if (!line.height) line.height = fallbackHeight;
      lines.push(line);
      line = { pieces: [], width: 0, height: 0, align: paragraph.align };
    };
    if (paragraph.spaceBeforePt && lines.length) lines.push({ pieces: [], width: 0, height: paragraph.spaceBeforePt, align: "left" });
    const runs = paragraph.bullet && paragraph.runs[0] ? [{ ...paragraph.runs[0], text: `${paragraph.bullet} ` }, ...paragraph.runs] : paragraph.runs;
    for (const run of runs) {
      const tokens = run.text.split(/(\n|\s+)/).filter((token) => token !== "");
      for (const token of tokens) {
        if (token === "\n") {
          pushLine();
          continue;
        }
        const tokenWidth = measure(token, run);
        if (line.width + tokenWidth > width && line.pieces.length && !/^\s+$/.test(token)) pushLine();
        if (!line.pieces.length && /^\s+$/.test(token)) continue;
        const last = line.pieces[line.pieces.length - 1];
        if (last && last.run === run) last.text += token;
        else line.pieces.push({ text: token, run });
        line.width += tokenWidth;
        line.height = Math.max(line.height, run.sizePt * 1.2);
      }
    }
    pushLine();
    if (paragraph.spaceAfterPt) lines.push({ pieces: [], width: 0, height: paragraph.spaceAfterPt, align: "left" });
  }
  while (lines.length && !lines[lines.length - 1]!.pieces.length) lines.pop();
  if (!lines.some((line) => line.pieces.length)) return "";
  const total = lines.reduce((sum, line) => sum + line.height, 0);
  let y = anchor === "ctr" ? y1 + (y2 - y1 - total) / 2 : anchor === "b" ? y2 - total : y1;
  const parts: string[] = [];
  for (const line of lines) {
    const baseline = y + line.height * 0.8;
    y += line.height;
    if (!line.pieces.length) continue;
    const textAnchor = line.align === "center" ? "middle" : line.align === "right" ? "end" : "start";
    const x = line.align === "center" ? (x1 + x2) / 2 : line.align === "right" ? x2 : x1;
    const spans = line.pieces.map((piece) => {
      const run = piece.run;
      return `<tspan font-family="${escapeHtml(run.font).replace(/&quot;/g, "'")}" font-size="${f(run.sizePt)}"${run.bold ? ' font-weight="bold"' : ""}${run.italic ? ' font-style="italic"' : ""}${run.underline ? ' text-decoration="underline"' : ""} fill="${run.color}">${escapeHtml(piece.text.replace(/\s+$/, (match) => (piece === line.pieces[line.pieces.length - 1] ? "" : match)))}</tspan>`;
    }).join("");
    parts.push(`<text x="${f(x)}" y="${f(baseline)}" text-anchor="${textAnchor}" xml:space="preserve">${spans}</text>`);
  }
  if (vertical) {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    return `<g transform="rotate(-90 ${f(cx)} ${f(cy)})">${parts.join("")}</g>`;
  }
  return parts.join("");
}

/** Word text box content (w:txbxContent) laid out as SVG text inside a box. */
export function wordContentSvgText(content: Element, box: [number, number, number, number], anchor: string, scope: RenderScope): string {
  return layoutText(wordParagraphs(content, scope, undefined), box, anchor, false);
}

function shapeText(element: Element, widthPt: number, heightPt: number, textRect: [number, number, number, number] | undefined, scope: RenderScope): string {
  const bodyPr = child(element, "bodyPr") ?? path(element, "txBody", "bodyPr");
  const inset = (name: string, fallback: number) => emuToPt(numAttr(bodyPr, name) ?? fallback);
  const rect = textRect ?? [0, 0, widthPt, heightPt];
  const box: [number, number, number, number] = [rect[0] + inset("lIns", 91440), rect[1] + inset("tIns", 45720), rect[2] - inset("rIns", 91440), rect[3] - inset("bIns", 45720)];
  const anchor = attr(bodyPr, "anchor") ?? "t";
  const vert = attr(bodyPr, "vert");
  const vertical = vert === "vert270" || vert === "vert";
  const fontRefColor = resolveDrawingColor(scope.ctx.theme, path(element, "style", "fontRef"));
  const wordText = path(element, "txbx", "txbxContent");
  if (wordText) return layoutText(wordParagraphs(wordText, scope, fontRefColor), box, anchor, vertical);
  const txBody = child(element, "txBody");
  if (txBody) return layoutText(drawingParagraphs(txBody, scope, fontRefColor), box, anchor, vertical);
  return "";
}

// ----- composition ---------------------------------------------------------------

function renderItem(item: ShapeItem, scope: RenderScope, defs: string[]): string {
  const { element, xPt: x, yPt: y, widthPt: w, heightPt: h } = item;
  const spPr = child(element, "spPr");
  const xfrm = child(spPr, "xfrm") ?? child(element, "xfrm");
  const rotation = (numAttr(xfrm, "rot") ?? 0) / 60000;
  const flipH = attr(xfrm, "flipH") === "1";
  const flipV = attr(xfrm, "flipV") === "1";
  const transforms: string[] = [`translate(${f(x)} ${f(y)})`];
  if (rotation) transforms.push(`rotate(${f(rotation)} ${f(w / 2)} ${f(h / 2)})`);
  if (flipH || flipV) transforms.push(`translate(${flipH ? f(w) : 0} ${flipV ? f(h) : 0}) scale(${flipH ? -1 : 1} ${flipV ? -1 : 1})`);
  const open = `<g transform="${transforms.join(" ")}">`;
  if (item.kind === "picture" || (item.imageSrc && !child(spPr, "prstGeom") && !child(spPr, "custGeom"))) {
    if (!item.imageSrc) return "";
    return `${open}<image x="0" y="0" width="${f(w)}" height="${f(h)}" preserveAspectRatio="none" href="${escapeHtml(item.imageSrc)}"/></g>`;
  }
  if (item.kind === "frame") return "";
  const prst = attr(child(spPr, "prstGeom"), "prst");
  const custom = child(spPr, "custGeom");
  const geometry = (custom ? customGeometry(custom, w, h) : null) ?? presetGeometry(prst ?? "rect", w, h, adjustments(child(spPr, "prstGeom")));
  const isOpen = Boolean(geometry.open) || element.localName === "cxnSp";
  const paint = paintFor(element, scope, item.imageSrc, isOpen);
  defs.push(...paint.defs);
  const strokeAttrs = paint.stroke === "none"
    ? ' stroke="none"'
    : ` stroke="${paint.stroke}" stroke-width="${f(paint.strokeWidth)}"${paint.dash ? ` stroke-dasharray="${paint.dash}"` : ""} stroke-linejoin="round"`;
  const markers = `${paint.head ? ` marker-start="url(#${paint.head})"` : ""}${paint.tail ? ` marker-end="url(#${paint.tail})"` : ""}`;
  const parts: string[] = [open];
  if (item.imageSrc && !isOpen) {
    const clipId = `docxc${++gradientCounter}`;
    defs.push(`<clipPath id="${clipId}"><path d="${geometry.d}"/></clipPath>`);
    parts.push(`<image x="0" y="0" width="${f(w)}" height="${f(h)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" href="${escapeHtml(item.imageSrc)}"/>`);
  }
  if (geometry.d) {
    parts.push(`<path d="${geometry.d}" fill="${isOpen ? "none" : paint.fill}"${paint.fillOpacity !== undefined && !isOpen ? ` fill-opacity="${f(paint.fillOpacity)}"` : ""} fill-rule="evenodd"${strokeAttrs}${markers}/>`);
  }
  if (geometry.detail && paint.stroke !== "none") parts.push(`<path d="${geometry.detail}" fill="none"${strokeAttrs}/>`);
  // Text is laid out unflipped and unrotated relative to the flip (Word keeps it readable).
  const text = shapeText(element, w, h, geometry.text, scope);
  parts.push("</g>");
  if (text) {
    const textTransforms = [`translate(${f(x)} ${f(y)})`];
    if (rotation) textTransforms.push(`rotate(${f(rotation)} ${f(w / 2)} ${f(h / 2)})`);
    parts.push(`<g transform="${textTransforms.join(" ")}">${text}</g>`);
  }
  return parts.join("");
}

export function renderShapeGroup(items: ShapeItem[], widthPt: number, heightPt: number, scope: RenderScope): string | null {
  if (!items.length) return null;
  const defs: string[] = [];
  const body = items.map((item) => renderItem(item, scope, defs)).join("");
  if (!body.replace(/<\/?g[^>]*>/g, "")) return null;
  // Strokes and arrowheads can sit on the edge: give them room.
  const pad = 2;
  let minX = 0;
  let minY = 0;
  let maxX = widthPt;
  let maxY = heightPt;
  for (const item of items) {
    minX = Math.min(minX, item.xPt);
    minY = Math.min(minY, item.yPt);
    maxX = Math.max(maxX, item.xPt + item.widthPt);
    maxY = Math.max(maxY, item.yPt + item.heightPt);
  }
  const W = Math.max(1, widthPt);
  const H = Math.max(1, heightPt);
  const vbW = Math.max(W, maxX - minX) + pad * 2;
  const vbH = Math.max(H, maxY - minY) + pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(minX - pad)} ${f(minY - pad)} ${f(vbW)} ${f(vbH)}" width="${f(W + pad * 2)}pt" height="${f(H + pad * 2)}pt" overflow="visible">${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${body}</svg>`;
}

/**
 * SmartArt: Word stores a pre-laid-out "drawing" part (dsp:drawing) next to
 * the diagram data. Draw it; when it is missing, list the data's text.
 */
export async function renderDiagramDrawing(relIds: Element, widthPt: number, heightPt: number, scope: RenderScope): Promise<string | null> {
  const dataRel = scope.rels.get(attr(relIds, "dm") ?? "");
  if (!dataRel || dataRel.external) return null;
  const dataDocument = await scope.ctx.opc.xml(dataRel.target);
  // The drawing part is referenced from the data part's extension list.
  const drawingId = attr(firstDescendant(dataDocument, "dataModelExt"), "relId");
  let drawingDocument: Document | null = null;
  if (drawingId) {
    const target = scope.rels.get(drawingId);
    if (target && !target.external) drawingDocument = await scope.ctx.opc.xml(target.target);
  }
  if (!drawingDocument) {
    for (const relationship of scope.rels.values()) {
      if (relationship.type.endsWith("/diagramDrawing") && !relationship.external) {
        const candidate = await scope.ctx.opc.xml(relationship.target);
        // Several SmartArts share a part's relationships: match by data model id.
        if (candidate && (!drawingDocument || relationship.id === drawingId)) drawingDocument = candidate;
        if (relationship.id === drawingId) break;
      }
    }
  }
  const tree = firstDescendant(drawingDocument, "spTree");
  if (tree) {
    const items: ShapeItem[] = [];
    for (const shape of children(tree, "sp")) {
      const xfrm = path(shape, "spPr", "xfrm");
      items.push({
        kind: "shape",
        element: shape,
        xPt: emuToPt(numAttr(child(xfrm, "off"), "x") ?? 0),
        yPt: emuToPt(numAttr(child(xfrm, "off"), "y") ?? 0),
        widthPt: emuToPt(numAttr(child(xfrm, "ext"), "cx") ?? 0),
        heightPt: emuToPt(numAttr(child(xfrm, "ext"), "cy") ?? 0),
      });
    }
    // dsp:txXfrm gives the text box when it differs from the shape.
    const svg = renderShapeGroup(items, widthPt, heightPt, scope);
    if (svg) return svg;
  }
  // No drawing part: a simple vertical list of the diagram's node texts.
  const texts = descendants(firstDescendant(dataDocument, "ptLst"), "pt")
    .filter((point) => !attr(point, "type") || attr(point, "type") === "node")
    .map((point) => descendants(point, "t").map((node) => node.textContent ?? "").join(""))
    .filter((text) => text.trim());
  if (!texts.length) return null;
  const rowHeight = Math.min(36, Math.max(18, heightPt / texts.length));
  const height = rowHeight * texts.length;
  const fill = `#${scope.ctx.theme.colors.get("accent1") ?? "4472C4"}`;
  const rows = texts.map((text, index) => {
    const y = index * rowHeight;
    return `<rect x="0" y="${f(y + 2)}" width="${f(widthPt)}" height="${f(rowHeight - 4)}" rx="4" fill="${fill}"/><text x="${f(widthPt / 2)}" y="${f(y + rowHeight / 2)}" text-anchor="middle" dominant-baseline="middle" font-family="Calibri, Carlito, sans-serif" font-size="${f(Math.min(12, rowHeight * 0.45))}" fill="#FFFFFF">${escapeHtml(text)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(widthPt)} ${f(height)}" width="${f(widthPt)}pt" height="${f(height)}pt">${rows.join("")}</svg>`;
}
