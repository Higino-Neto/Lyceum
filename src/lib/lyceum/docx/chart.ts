import type { RenderScope } from "./context";
import { attr, child, children, descendants, escapeHtml, firstDescendant, numAttr, path, val } from "./xml";
import { applyTintShade, resolveDrawingColor, type DocxTheme } from "./theme";
import { maxOf } from "../arrays";

/**
 * DrawingML charts → SVG. Word stores charts as data (with cached values),
 * not pictures, so the chart is drawn here from that cache: bar/column
 * (clustered, stacked, 100%), line, area, pie/doughnut, scatter and radar,
 * with title, legend, axes, gridlines and data labels.
 */

interface Series {
  name: string;
  color: string;
  categories: string[];
  values: Array<number | null>;
  xValues?: Array<number | null>;
  pointColors: Map<number, string>;
  marker: boolean;
  smooth: boolean;
}

interface ChartGroup {
  type: "bar" | "line" | "area" | "pie" | "doughnut" | "scatter" | "radar";
  horizontal: boolean;
  grouping: string;
  series: Series[];
  holeSize: number;
  showValues: boolean;
  showPercent: boolean;
}

const FONT = "Calibri, Carlito, Arial, sans-serif";

function cachedStrings(container: Element | undefined): string[] {
  const cache = firstDescendant(container, "strCache") ?? firstDescendant(container, "numCache") ?? firstDescendant(container, "multiLvlStrCache");
  if (!cache) {
    const literal = firstDescendant(container, "strLit") ?? firstDescendant(container, "numLit");
    if (!literal) return [];
    return pointsOf(literal).map((value) => value ?? "");
  }
  if (cache.localName === "multiLvlStrCache") {
    const level = children(child(cache, "lvl") ? cache : cache, "lvl")[0];
    return pointsOf(level).map((value) => value ?? "");
  }
  return pointsOf(cache).map((value) => value ?? "");
}

function pointsOf(cache: Element | undefined): Array<string | undefined> {
  if (!cache) return [];
  const count = numAttr(child(cache, "ptCount"), "val") ?? 0;
  const values: Array<string | undefined> = new Array(count).fill(undefined);
  for (const point of children(cache, "pt")) {
    const index = numAttr(point, "idx") ?? 0;
    values[index] = child(point, "v")?.textContent ?? undefined;
  }
  return values;
}

function cachedNumbers(container: Element | undefined): Array<number | null> {
  return cachedStrings(container).map((value) => {
    const number = Number(value);
    return value === "" || !Number.isFinite(number) ? null : number;
  });
}

function seriesColor(theme: DocxTheme, index: number): string {
  const accents = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
  const fallback = ["4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"];
  const base = theme.colors.get(accents[index % 6]!) ?? fallback[index % 6]!;
  const round = Math.floor(index / 6);
  if (round === 0) return `#${base}`;
  // Further series reuse the accents darker, then lighter, like Office.
  return `#${round % 2 === 1 ? applyTintShade(base, undefined, "99") : applyTintShade(base, "99")}`;
}

function shapeColor(theme: DocxTheme, spPr: Element | undefined): string | undefined {
  return resolveDrawingColor(theme, child(spPr, "solidFill")) ?? resolveDrawingColor(theme, path(spPr, "ln", "solidFill"));
}

function richText(element: Element | undefined): string {
  if (!element) return "";
  const paragraphs = descendants(element, "p").map((paragraph) => descendants(paragraph, "t").map((node) => node.textContent ?? "").join(""));
  const text = paragraphs.filter(Boolean).join(" ");
  if (text) return text;
  return cachedStrings(path(element, "tx")).join(" ");
}

function parseSeries(ser: Element, index: number, theme: DocxTheme, type: ChartGroup["type"]): Series {
  const name = cachedStrings(child(ser, "tx")).join(" ") || child(child(ser, "tx"), "v")?.textContent || `Série ${index + 1}`;
  const spPr = child(ser, "spPr");
  const color = shapeColor(theme, spPr) ?? seriesColor(theme, numAttr(child(ser, "idx"), "val") ?? index);
  const pointColors = new Map<number, string>();
  for (const point of children(ser, "dPt")) {
    const pointIndex = numAttr(child(point, "idx"), "val");
    const pointColor = shapeColor(theme, child(point, "spPr"));
    if (pointIndex !== undefined && pointColor) pointColors.set(pointIndex, pointColor);
  }
  const isScatter = type === "scatter";
  const values = cachedNumbers(child(ser, isScatter ? "yVal" : "val"));
  const categories = cachedStrings(child(ser, isScatter ? "xVal" : "cat"));
  const markerSymbol = val(child(ser, "marker"), "symbol");
  return {
    name,
    color,
    categories,
    values,
    xValues: isScatter ? cachedNumbers(child(ser, "xVal")) : undefined,
    pointColors,
    marker: type === "scatter" ? markerSymbol !== "none" : markerSymbol !== undefined && markerSymbol !== "none",
    smooth: val(ser, "smooth") === "1",
  };
}

function parseGroups(plotArea: Element, theme: DocxTheme): ChartGroup[] {
  const groups: ChartGroup[] = [];
  const mapping: Record<string, ChartGroup["type"]> = {
    barChart: "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", stockChart: "line",
    areaChart: "area", area3DChart: "area", pieChart: "pie", pie3DChart: "pie", ofPieChart: "pie",
    doughnutChart: "doughnut", scatterChart: "scatter", bubbleChart: "scatter", radarChart: "radar",
  };
  for (const node of children(plotArea)) {
    const type = mapping[node.localName];
    if (!type) continue;
    const labels = child(node, "dLbls");
    const group: ChartGroup = {
      type,
      horizontal: val(node, "barDir") === "bar",
      grouping: val(node, "grouping") ?? "clustered",
      series: [],
      holeSize: numAttr(child(node, "holeSize"), "val") ?? 50,
      showValues: val(labels, "showVal") === "1",
      showPercent: val(labels, "showPercent") === "1",
    };
    children(node, "ser").forEach((ser, index) => {
      const series = parseSeries(ser, index, theme, type);
      const serLabels = child(ser, "dLbls");
      if (val(serLabels, "showVal") === "1") group.showValues = true;
      if (val(serLabels, "showPercent") === "1") group.showPercent = true;
      group.series.push(series);
    });
    if (group.series.length) groups.push(group);
  }
  return groups;
}

function niceScale(min: number, max: number, ticks = 5): { min: number; max: number; step: number } {
  if (min === max) {
    if (max === 0) return { min: 0, max: 1, step: 0.2 };
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  const range = max - min;
  const rough = range / ticks;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  const step = (residual > 5 ? 10 : residual > 2 ? 5 : residual > 1 ? 2 : 1) * magnitude;
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step };
}

function formatNumber(value: number, formatCode: string | undefined): string {
  const percent = formatCode?.includes("%");
  const shown = percent ? value * 100 : value;
  const decimals = formatCode ? /0\.(0+)/.exec(formatCode)?.[1]?.length : undefined;
  const text = decimals !== undefined && decimals !== null
    ? shown.toFixed(decimals)
    : Math.abs(shown) >= 1000 || Number.isInteger(shown) ? String(Math.round(shown * 100) / 100) : String(Number(shown.toPrecision(4)));
  return percent ? `${text}%` : text;
}

const f = (value: number) => String(Math.round(value * 100) / 100);

function text(x: number, y: number, content: string, size: number, options: { anchor?: string; weight?: string; color?: string; rotate?: number; baseline?: string } = {}) {
  const rotation = options.rotate ? ` transform="rotate(${options.rotate} ${f(x)} ${f(y)})"` : "";
  return `<text x="${f(x)}" y="${f(y)}" font-family="${FONT}" font-size="${f(size)}" fill="${options.color ?? "#595959"}" text-anchor="${options.anchor ?? "middle"}" dominant-baseline="${options.baseline ?? "middle"}"${options.weight ? ` font-weight="${options.weight}"` : ""}${rotation}>${escapeHtml(content)}</text>`;
}

function truncate(label: string, max: number) {
  return label.length > max ? `${label.slice(0, Math.max(1, max - 1))}…` : label;
}

function renderPie(group: ChartGroup, x: number, y: number, w: number, h: number, fontSize: number): string {
  const series = group.series[0]!;
  const values = series.values.map((value) => Math.max(0, value ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const radius = Math.min(w, h) / 2 * 0.92;
  const inner = group.type === "doughnut" ? radius * (group.holeSize / 100) : 0;
  let angle = -Math.PI / 2;
  const parts: string[] = [];
  values.forEach((value, index) => {
    const sweep = (value / total) * Math.PI * 2;
    if (sweep <= 0) return;
    const end = angle + sweep;
    const large = sweep > Math.PI ? 1 : 0;
    const color = series.pointColors.get(index) ?? seriesColorFromList(index, series.color);
    const p = (r: number, a: number) => `${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`;
    const d = sweep >= Math.PI * 2 - 1e-6
      ? `M${p(radius, 0)}A${f(radius)} ${f(radius)} 0 1 1 ${p(radius, Math.PI)}A${f(radius)} ${f(radius)} 0 1 1 ${p(radius, 0)}Z`
      : inner > 0
        ? `M${p(radius, angle)}A${f(radius)} ${f(radius)} 0 ${large} 1 ${p(radius, end)}L${p(inner, end)}A${f(inner)} ${f(inner)} 0 ${large} 0 ${p(inner, angle)}Z`
        : `M${f(cx)} ${f(cy)}L${p(radius, angle)}A${f(radius)} ${f(radius)} 0 ${large} 1 ${p(radius, end)}Z`;
    parts.push(`<path d="${d}" fill="${color}" stroke="#fff" stroke-width="1"/>`);
    if (group.showValues || group.showPercent) {
      const middle = angle + sweep / 2;
      const labelRadius = inner > 0 ? (radius + inner) / 2 : radius * 0.65;
      const label = group.showPercent ? `${Math.round((value / total) * 100)}%` : formatNumber(value, undefined);
      parts.push(text(cx + labelRadius * Math.cos(middle), cy + labelRadius * Math.sin(middle), label, fontSize, { color: "#fff", weight: "bold" }));
    }
    angle = end;
  });
  return parts.join("");
}

const PIE_COLORS = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47", "#264478", "#9E480E", "#636363", "#997300"];
let pieTheme: DocxTheme | null = null;
function seriesColorFromList(index: number, fallback: string) {
  if (pieTheme) return seriesColor(pieTheme, index);
  return PIE_COLORS[index % PIE_COLORS.length] ?? fallback;
}

function renderAxes(
  groups: ChartGroup[],
  plot: { x: number; y: number; w: number; h: number },
  fontSize: number,
  plotArea: Element,
): string {
  const parts: string[] = [];
  const cartesian = groups.filter((group) => group.type !== "pie" && group.type !== "doughnut" && group.type !== "radar");
  if (!cartesian.length) return "";
  const horizontal = cartesian.some((group) => group.type === "bar" && group.horizontal);
  const scatter = cartesian.every((group) => group.type === "scatter");
  const valueAxis = children(plotArea, "valAx").find((axis) => val(axis, "delete") !== "1") ?? children(plotArea, "valAx")[0];
  const categoryAxis = children(plotArea, "catAx")[0] ?? children(plotArea, "dateAx")[0];
  const formatCode = attr(child(valueAxis, "numFmt"), "formatCode");
  const percentStacked = cartesian.some((group) => group.grouping === "percentStacked");

  // Value range.
  let min = Infinity;
  let max = -Infinity;
  for (const group of cartesian) {
    if (group.grouping === "stacked" || group.grouping === "percentStacked") {
      const length = maxOf(group.series.map((series) => series.values.length));
      for (let index = 0; index < length; index += 1) {
        let positive = 0;
        let negative = 0;
        for (const series of group.series) {
          const value = series.values[index] ?? 0;
          if (value >= 0) positive += value;
          else negative += value;
        }
        if (group.grouping === "percentStacked") {
          max = Math.max(max, positive > 0 ? 1 : 0);
          min = Math.min(min, negative < 0 ? -1 : 0);
        } else {
          max = Math.max(max, positive);
          min = Math.min(min, negative);
        }
      }
    } else {
      for (const series of group.series) for (const value of series.values) if (value !== null) {
        max = Math.max(max, value);
        min = Math.min(min, value);
      }
    }
  }
  if (!Number.isFinite(min)) {
    min = 0;
    max = 1;
  }
  if (!scatter || min > 0) min = Math.min(0, min);
  const fixedMin = numAttr(child(child(valueAxis, "scaling"), "min"), "val");
  const fixedMax = numAttr(child(child(valueAxis, "scaling"), "max"), "val");
  const scale = niceScale(fixedMin ?? min, fixedMax ?? max);
  if (fixedMin !== undefined) scale.min = fixedMin;
  if (fixedMax !== undefined) scale.max = fixedMax;
  const valueSpan = scale.max - scale.min || 1;
  const valueToPos = (value: number) => horizontal
    ? plot.x + ((value - scale.min) / valueSpan) * plot.w
    : plot.y + plot.h - ((value - scale.min) / valueSpan) * plot.h;

  const gridlines = valueAxis ? Boolean(child(valueAxis, "majorGridlines")) : true;
  for (let value = scale.min; value <= scale.max + scale.step / 1000; value += scale.step) {
    const position = valueToPos(value);
    if (gridlines) {
      parts.push(horizontal
        ? `<line x1="${f(position)}" y1="${f(plot.y)}" x2="${f(position)}" y2="${f(plot.y + plot.h)}" stroke="#D9D9D9" stroke-width="0.75"/>`
        : `<line x1="${f(plot.x)}" y1="${f(position)}" x2="${f(plot.x + plot.w)}" y2="${f(position)}" stroke="#D9D9D9" stroke-width="0.75"/>`);
    }
    if (val(valueAxis, "delete") !== "1") {
      const label = formatNumber(value, percentStacked && !formatCode ? "0%" : formatCode);
      parts.push(horizontal
        ? text(position, plot.y + plot.h + fontSize, label, fontSize)
        : text(plot.x - fontSize * 0.4, position, label, fontSize, { anchor: "end" }));
    }
  }

  // Categories.
  const categories = cartesian.flatMap((group) => group.series).find((series) => series.categories.length)?.categories
    ?? Array.from({ length: maxOf(cartesian.flatMap((group) => group.series.map((series) => series.values.length))) }, (_, index) => String(index + 1));
  const count = Math.max(1, ...cartesian.flatMap((group) => group.series.map((series) => series.values.length)), categories.length);
  const band = (horizontal ? plot.h : plot.w) / count;
  const baseline = valueToPos(Math.max(scale.min, Math.min(scale.max, 0)));

  if (scatter) {
    const xs = cartesian.flatMap((group) => group.series.flatMap((series) => series.xValues ?? [])).filter((value): value is number => value !== null);
    const xScale = niceScale(Math.min(0, ...xs), Math.max(maxOf(xs), 1));
    const xToPos = (value: number) => plot.x + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * plot.w;
    for (let value = xScale.min; value <= xScale.max + xScale.step / 1000; value += xScale.step) {
      parts.push(text(xToPos(value), plot.y + plot.h + fontSize, formatNumber(value, undefined), fontSize));
    }
    for (const group of cartesian) for (const series of group.series) {
      const points = series.values.map((value, index) => (value === null || series.xValues?.[index] == null ? null : [xToPos(series.xValues[index]!), valueToPos(value)] as const)).filter(Boolean) as Array<readonly [number, number]>;
      if (points.length > 1 && !series.marker) parts.push(`<polyline points="${points.map(([px, py]) => `${f(px)},${f(py)}`).join(" ")}" fill="none" stroke="${series.color}" stroke-width="2"/>`);
      for (const [px, py] of points) parts.push(`<circle cx="${f(px)}" cy="${f(py)}" r="3" fill="${series.color}"/>`);
    }
  } else {
    if (val(categoryAxis, "delete") !== "1") {
      const maxChars = Math.max(3, Math.floor(band / (fontSize * 0.55)));
      categories.slice(0, count).forEach((category, index) => {
        const center = (horizontal ? plot.y : plot.x) + band * (index + 0.5);
        const label = truncate(category, horizontal ? 18 : maxChars);
        parts.push(horizontal
          ? text(plot.x - fontSize * 0.4, center, label, fontSize, { anchor: "end" })
          : text(center, plot.y + plot.h + fontSize, label, fontSize));
      });
    }
    for (const group of cartesian) {
      const barGroups = group.type === "bar";
      if (barGroups) {
        const stacked = group.grouping === "stacked" || group.grouping === "percentStacked";
        const seriesCount = group.series.length;
        const groupWidth = band * 0.66;
        const barWidth = stacked ? groupWidth : groupWidth / seriesCount;
        for (let index = 0; index < count; index += 1) {
          let positive = 0;
          let negative = 0;
          const total = group.grouping === "percentStacked" ? group.series.reduce((sum, series) => sum + Math.abs(series.values[index] ?? 0), 0) || 1 : 1;
          group.series.forEach((series, seriesIndex) => {
            const raw = series.values[index];
            if (raw === null || raw === undefined) return;
            const value = raw / total;
            let from: number;
            let to: number;
            if (stacked) {
              from = value >= 0 ? positive : negative;
              to = from + value;
              if (value >= 0) positive = to;
              else negative = to;
            } else {
              from = 0;
              to = value;
            }
            const start = valueToPos(Math.max(scale.min, Math.min(scale.max, from)));
            const end = valueToPos(Math.max(scale.min, Math.min(scale.max, to)));
            const offset = (horizontal ? plot.y : plot.x) + band * index + (band - groupWidth) / 2 + (stacked ? 0 : barWidth * seriesIndex);
            const color = series.pointColors.get(index) ?? series.color;
            parts.push(horizontal
              ? `<rect x="${f(Math.min(start, end))}" y="${f(offset)}" width="${f(Math.abs(end - start))}" height="${f(barWidth * 0.95)}" fill="${color}"/>`
              : `<rect x="${f(offset)}" y="${f(Math.min(start, end))}" width="${f(barWidth * 0.95)}" height="${f(Math.abs(end - start))}" fill="${color}"/>`);
            if (group.showValues) {
              const label = formatNumber(raw, formatCode);
              parts.push(horizontal
                ? text(Math.max(start, end) + fontSize * 0.3, offset + barWidth / 2, label, fontSize * 0.9, { anchor: "start" })
                : text(offset + barWidth / 2, Math.min(start, end) - fontSize * 0.6, label, fontSize * 0.9));
            }
          });
        }
      } else {
        const stacked = group.grouping === "stacked" || group.grouping === "percentStacked";
        const running = new Array(count).fill(0);
        group.series.forEach((series) => {
          const points: Array<[number, number] | null> = [];
          for (let index = 0; index < count; index += 1) {
            const raw = series.values[index];
            if (raw === null || raw === undefined) {
              points.push(null);
              continue;
            }
            const total = group.grouping === "percentStacked" ? group.series.reduce((sum, item) => sum + Math.abs(item.values[index] ?? 0), 0) || 1 : 1;
            const value = stacked ? running[index] + raw / total : raw;
            if (stacked) running[index] = value;
            points.push([plot.x + band * (index + 0.5), valueToPos(value)]);
          }
          const defined = points.filter((point): point is [number, number] => point !== null);
          if (group.type === "area" && defined.length) {
            const d = `M${f(defined[0]![0])} ${f(baseline)}L${defined.map(([px, py]) => `${f(px)} ${f(py)}`).join("L")}L${f(defined[defined.length - 1]![0])} ${f(baseline)}Z`;
            parts.push(`<path d="${d}" fill="${series.color}" fill-opacity="0.85"/>`);
          } else if (defined.length) {
            parts.push(`<polyline points="${defined.map(([px, py]) => `${f(px)},${f(py)}`).join(" ")}" fill="none" stroke="${series.color}" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`);
            if (series.marker) for (const [px, py] of defined) parts.push(`<circle cx="${f(px)}" cy="${f(py)}" r="2.75" fill="${series.color}"/>`);
          }
          if (group.showValues) {
            series.values.forEach((raw, index) => {
              const point = points[index];
              if (point && raw !== null) parts.push(text(point[0], point[1] - fontSize * 0.8, formatNumber(raw, formatCode), fontSize * 0.9));
            });
          }
        });
      }
    }
  }
  // Axis line along the zero baseline.
  parts.push(horizontal
    ? `<line x1="${f(baseline)}" y1="${f(plot.y)}" x2="${f(baseline)}" y2="${f(plot.y + plot.h)}" stroke="#BFBFBF" stroke-width="0.75"/>`
    : `<line x1="${f(plot.x)}" y1="${f(baseline)}" x2="${f(plot.x + plot.w)}" y2="${f(baseline)}" stroke="#BFBFBF" stroke-width="0.75"/>`);
  return parts.join("");
}

function renderRadar(group: ChartGroup, x: number, y: number, w: number, h: number, fontSize: number): string {
  const parts: string[] = [];
  const count = maxOf(group.series.map((series) => series.values.length));
  const max = niceScale(0, maxOf(group.series.flatMap((series) => series.values.map((value) => value ?? 0)))).max;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const radius = Math.min(w, h) / 2 * 0.8;
  const point = (index: number, value: number) => {
    const angle = -Math.PI / 2 + (index / count) * Math.PI * 2;
    return [cx + (value / max) * radius * Math.cos(angle), cy + (value / max) * radius * Math.sin(angle)] as const;
  };
  for (let ring = 1; ring <= 4; ring += 1) {
    const ringPoints = Array.from({ length: count }, (_, index) => point(index, (max * ring) / 4));
    parts.push(`<polygon points="${ringPoints.map(([px, py]) => `${f(px)},${f(py)}`).join(" ")}" fill="none" stroke="#D9D9D9" stroke-width="0.75"/>`);
  }
  const categories = group.series[0]?.categories ?? [];
  for (let index = 0; index < count; index += 1) {
    const [px, py] = point(index, max * 1.12);
    parts.push(text(px, py, truncate(categories[index] ?? String(index + 1), 14), fontSize));
  }
  for (const series of group.series) {
    const points = series.values.map((value, index) => point(index, value ?? 0));
    parts.push(`<polygon points="${points.map(([px, py]) => `${f(px)},${f(py)}`).join(" ")}" fill="${series.color}" fill-opacity="0.2" stroke="${series.color}" stroke-width="2"/>`);
  }
  return parts.join("");
}

export async function renderChart(partPath: string, widthPt: number, heightPt: number, scope: RenderScope): Promise<string | null> {
  const document = await scope.ctx.opc.xml(partPath);
  const chart = firstDescendant(document, "chart");
  const plotArea = child(chart, "plotArea");
  if (!chart || !plotArea) return null;
  const theme = scope.ctx.theme;
  pieTheme = theme;
  const groups = parseGroups(plotArea, theme);
  if (groups.length === 0) return null;
  const W = widthPt > 0 ? widthPt : 432;
  const H = heightPt > 0 ? heightPt : 252;
  const fontSize = Math.max(7, Math.min(11, (numAttr(firstDescendant(child(chart.parentElement ?? chart, "txPr"), "defRPr"), "sz") ?? 1000) / 100));
  const parts: string[] = [];
  let top = 8;
  const titleElement = child(chart, "title");
  const autoTitleDeleted = val(chart, "autoTitleDeleted") === "1";
  let title = titleElement ? richText(child(titleElement, "tx")) : "";
  if (!title && titleElement && !autoTitleDeleted && groups.length === 1 && groups[0]!.series.length === 1) title = groups[0]!.series[0]!.name;
  if (title) {
    parts.push(text(W / 2, top + fontSize * 0.8, title, fontSize * 1.35, { color: "#404040" }));
    top += fontSize * 2.2;
  }

  // Legend.
  const legend = child(chart, "legend");
  const legendPosition = legend ? val(legend, "legendPos") ?? "r" : null;
  const isPie = groups.every((group) => group.type === "pie" || group.type === "doughnut");
  const legendEntries = isPie
    ? (groups[0]!.series[0]!.categories.length ? groups[0]!.series[0]!.categories : groups[0]!.series[0]!.values.map((_, index) => String(index + 1)))
      .map((label, index) => ({ label, color: groups[0]!.series[0]!.pointColors.get(index) ?? seriesColor(theme, index) }))
    : groups.flatMap((group) => group.series).map((series) => ({ label: series.name, color: series.color }));
  let plot = { x: 8, y: top, w: W - 16, h: H - top - 8 };
  if (legendPosition && legendEntries.length) {
    const swatch = fontSize * 0.8;
    if (legendPosition === "r" || legendPosition === "l") {
      const legendWidth = Math.min(W * 0.32, maxOf(legendEntries.map((entry) => entry.label.length)) * fontSize * 0.55 + swatch + 16);
      const startY = plot.y + Math.max(0, (plot.h - legendEntries.length * fontSize * 1.5) / 2);
      const legendX = legendPosition === "r" ? W - legendWidth - 4 : 4;
      legendEntries.forEach((entry, index) => {
        const ly = startY + index * fontSize * 1.5;
        parts.push(`<rect x="${f(legendX)}" y="${f(ly - swatch / 2)}" width="${f(swatch)}" height="${f(swatch)}" fill="${entry.color}"/>`);
        parts.push(text(legendX + swatch + 4, ly, truncate(entry.label, Math.floor((legendWidth - swatch - 8) / (fontSize * 0.55))), fontSize, { anchor: "start" }));
      });
      plot = legendPosition === "r" ? { ...plot, w: plot.w - legendWidth - 6 } : { ...plot, x: plot.x + legendWidth + 6, w: plot.w - legendWidth - 6 };
    } else {
      const rowY = legendPosition === "t" ? plot.y + fontSize * 0.6 : H - fontSize * 1.1;
      const widths = legendEntries.map((entry) => entry.label.length * fontSize * 0.55 + swatch + 14);
      let cursor = Math.max(8, (W - widths.reduce((sum, value) => sum + value, 0)) / 2);
      legendEntries.forEach((entry, index) => {
        parts.push(`<rect x="${f(cursor)}" y="${f(rowY - swatch / 2)}" width="${f(swatch)}" height="${f(swatch)}" fill="${entry.color}"/>`);
        parts.push(text(cursor + swatch + 4, rowY, entry.label, fontSize, { anchor: "start" }));
        cursor += widths[index]!;
      });
      plot = legendPosition === "t" ? { ...plot, y: plot.y + fontSize * 1.8, h: plot.h - fontSize * 1.8 } : { ...plot, h: plot.h - fontSize * 2 };
    }
  }

  if (isPie) {
    parts.push(renderPie(groups[0]!, plot.x, plot.y, plot.w, plot.h, fontSize));
  } else if (groups.every((group) => group.type === "radar")) {
    parts.push(renderRadar(groups[0]!, plot.x, plot.y, plot.w, plot.h, fontSize));
  } else {
    const horizontal = groups.some((group) => group.type === "bar" && group.horizontal);
    // Room for axis labels.
    const leftRoom = horizontal ? Math.min(plot.w * 0.3, 18 * fontSize * 0.55 + 6) : fontSize * 3.6;
    const inner = { x: plot.x + leftRoom, y: plot.y + fontSize * 0.6, w: plot.w - leftRoom - 6, h: plot.h - fontSize * 2.4 };
    parts.push(renderAxes(groups, inner, fontSize, plotArea));
  }
  pieTheme = null;
  const background = resolveDrawingColor(theme, child(child(document?.documentElement, "spPr"), "solidFill")) ?? "#FFFFFF";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(W)} ${f(H)}" width="${f(W)}pt" height="${f(H)}pt"><rect width="${f(W)}" height="${f(H)}" fill="${background}"/>${parts.join("")}</svg>`;
}
