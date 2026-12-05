import { attr, child, children, descendants, escapeHtml, firstDescendant, numAttr, path } from "./xml";
import { emuToPt, cssLengthToPt, round } from "./units";
import { emOf } from "./css";
import { resolveDrawingColor } from "./theme";
import { dataUri, sniffImage } from "./media";
import type { DocxResource, RenderScope } from "./context";
import { finalizeBlocks, renderNodes, alternateContentChildren, type BlockSpec } from "./render";
import { convertMetafile, convertTiff } from "./metafile";
import { renderChart } from "./chart";
import { renderShapeGroup, renderDiagramDrawing, wordContentSvgText, type ShapeItem } from "./shapes";

export interface DrawingResult {
  inline?: string;
  blocks: BlockSpec[];
}

interface Placement {
  mode: "inline" | "float" | "block";
  side?: "left" | "right";
  align?: "left" | "center" | "right";
  marginsPt: { top: number; right: number; bottom: number; left: number };
  behind: boolean;
  /** Anchored at the page corner and as large as the page (a cover). */
  fullPage?: boolean;
  /**
   * Word's own position for an object that takes no room in the text
   * (wrapNone, placed from its paragraph): left from the section's text
   * column, top from the anchor line. Only paginated output uses it; a
   * reflowable book keeps the object in the flow.
   */
  absolute?: { xPt: number; yPt: number };
}

// ----- image resources --------------------------------------------------------

export async function imageResource(relationshipId: string | undefined, scope: RenderScope): Promise<DocxResource | null> {
  if (!relationshipId) return null;
  const relationship = scope.rels.get(relationshipId);
  if (!relationship || relationship.external) return null;
  return imageResourceForPart(relationship.target, scope);
}

export async function imageResourceForPart(partPath: string, scope: RenderScope): Promise<DocxResource | null> {
  const ctx = scope.ctx;
  const key = partPath.toLowerCase();
  if (ctx.imageByPart.has(key)) return ctx.imageByPart.get(key) ?? null;
  const bytes = await ctx.opc.bytes(partPath);
  let resource: DocxResource | null = null;
  if (bytes) {
    let data = bytes;
    let type = sniffImage(bytes);
    if (type && !type.displayable) {
      const converted = type.mediaType === "image/tiff" ? convertTiff(bytes) : convertMetafile(bytes);
      if (converted) {
        data = converted.data;
        type = sniffImage(converted.data);
        ctx.stats.convertedImages += 1;
      } else {
        ctx.stats.unsupportedImages += 1;
        ctx.warnings.add(`Imagem ${type.extension.toUpperCase()} sem conversao possivel: ${partPath.split("/").pop()}.`);
        type = null;
      }
    }
    if (type) {
      resource = {
        href: `images/docx-${String(ctx.resources.length + 1).padStart(4, "0")}.${type.extension}`,
        mediaType: type.mediaType,
        data,
      };
      ctx.resources.push(resource);
    }
  }
  ctx.imageByPart.set(key, resource);
  return resource;
}

export function resourceSrc(resource: DocxResource, scope: RenderScope): string {
  return scope.mode === "header" ? dataUri(resource.mediaType, resource.data) : `../${resource.href}`;
}

// ----- placement --------------------------------------------------------------

function anchorPlacement(container: Element, widthPt: number, scope: RenderScope): Placement {
  const emu = (name: string) => emuToPt(numAttr(container, name) ?? 0);
  const marginsPt = { top: emu("distT"), right: emu("distR"), bottom: emu("distB"), left: emu("distL") };
  if (container.localName === "inline") return { mode: "inline", marginsPt, behind: false };
  const behind = attr(container, "behindDoc") === "1" || attr(container, "behindDoc") === "true";
  const wrap = children(container).find((node) => node.localName.startsWith("wrap"))?.localName ?? "wrapNone";
  const positionH = child(container, "positionH");
  const alignH = path(positionH, "align")?.textContent?.trim();
  const offset = path(positionH, "posOffset")?.textContent?.trim();
  let align: Placement["align"];
  if (alignH === "center") align = "center";
  else if (alignH === "right" || alignH === "outside") align = "right";
  else if (alignH === "left" || alignH === "inside") align = "left";
  else if (offset !== undefined) {
    const center = emuToPt(Number(offset)) + widthPt / 2;
    const reference = attr(positionH, "relativeFrom") === "page" ? scope.section.pageWidthPt / 2 - scope.section.margins.leftPt : scope.widthPt / 2;
    align = Math.abs(center - reference) < scope.widthPt * 0.08 ? "center" : center > reference ? "right" : "left";
  } else align = "left";
  const wide = widthPt > scope.widthPt * 0.62;
  if ((wrap === "wrapSquare" || wrap === "wrapTight" || wrap === "wrapThrough") && !wide && align !== "center") {
    return { mode: "float", side: align === "right" ? "right" : "left", align, marginsPt, behind };
  }
  const positionV = child(container, "positionV");
  const offsetV = Number(path(positionV, "posOffset")?.textContent?.trim() ?? "NaN");
  const heightPt = emuToPt(numAttr(child(container, "extent"), "cy") ?? 0);
  const fullPage = wrap === "wrapNone" && scope.mode === "body"
    && attr(positionH, "relativeFrom") === "page" && attr(positionV, "relativeFrom") === "page"
    && Math.abs(emuToPt(Number(offset ?? "NaN"))) < 18 && Math.abs(emuToPt(offsetV)) < 18
    && widthPt >= scope.section.pageWidthPt * 0.9 && heightPt >= scope.section.pageHeightPt * 0.85;
  let absolute: Placement["absolute"];
  const fromH = attr(positionH, "relativeFrom") ?? "column";
  const fromV = attr(positionV, "relativeFrom") ?? "paragraph";
  if (wrap === "wrapNone" && !fullPage && scope.mode === "body" && offset !== undefined && Number.isFinite(offsetV)
    && (fromV === "paragraph" || fromV === "line") && (fromH === "page" || fromH === "margin" || fromH === "column")) {
    const x = emuToPt(Number(offset)) - (fromH === "page" ? scope.section.margins.leftPt + scope.section.margins.gutterPt : 0);
    absolute = { xPt: x, yPt: emuToPt(offsetV) };
  }
  return { mode: "block", align, marginsPt, behind, fullPage, absolute };
}

function vmlPlacement(style: Map<string, string>, wrapType: string | undefined, widthPt: number, scope: RenderScope): Placement {
  const marginsPt = {
    top: cssLengthToPt(style.get("mso-wrap-distance-top")) ?? 0,
    right: cssLengthToPt(style.get("mso-wrap-distance-right")) ?? 9,
    bottom: cssLengthToPt(style.get("mso-wrap-distance-bottom")) ?? 0,
    left: cssLengthToPt(style.get("mso-wrap-distance-left")) ?? 9,
  };
  if (style.get("position") !== "absolute") return { mode: "inline", marginsPt, behind: false };
  const horizontal = style.get("mso-position-horizontal");
  let align: Placement["align"] = horizontal === "center" ? "center" : horizontal === "right" || horizontal === "outside" ? "right" : "left";
  if (!horizontal) {
    const left = cssLengthToPt(style.get("margin-left")) ?? cssLengthToPt(style.get("left")) ?? 0;
    const relative = style.get("mso-position-horizontal-relative");
    const center = (relative === "page" ? left - scope.section.margins.leftPt : left) + widthPt / 2;
    align = Math.abs(center - scope.widthPt / 2) < scope.widthPt * 0.08 ? "center" : center > scope.widthPt / 2 ? "right" : "left";
  }
  const behind = Number(style.get("z-index") ?? 0) < 0;
  const wide = widthPt > scope.widthPt * 0.62;
  if ((wrapType === "square" || wrapType === "tight" || wrapType === "through") && !wide && align !== "center") {
    return { mode: "float", side: align === "right" ? "right" : "left", align, marginsPt, behind };
  }
  return { mode: "block", align, marginsPt, behind };
}

function parseVmlStyle(value: string | undefined): Map<string, string> {
  const style = new Map<string, string>();
  for (const declaration of (value ?? "").split(";")) {
    const index = declaration.indexOf(":");
    if (index > 0) style.set(declaration.slice(0, index).trim().toLowerCase(), declaration.slice(index + 1).trim());
  }
  return style;
}

function placementDeclarations(placement: Placement, widthPt: number, scope: RenderScope): string[] {
  const declarations: string[] = [];
  const size = scope.ctx.baseSizePt;
  const margin = (value: number) => (value > 0.5 ? emOf(value, size) : "0");
  if (placement.mode === "float") {
    declarations.push(`float:${placement.side}`, `margin:${margin(placement.marginsPt.top)} ${margin(Math.max(placement.marginsPt.right, placement.side === "left" ? 6 : 0))} ${margin(placement.marginsPt.bottom)} ${margin(Math.max(placement.marginsPt.left, placement.side === "right" ? 6 : 0))}`);
  } else if (placement.mode === "block") {
    declarations.push("display:block");
    const vertical = `${margin(placement.marginsPt.top)} `;
    if (placement.align === "center") declarations.push(`margin:${vertical}auto ${margin(placement.marginsPt.bottom)}`);
    else if (placement.align === "right") declarations.push(`margin:${vertical}0 ${margin(placement.marginsPt.bottom)} auto`);
    else declarations.push(`margin:${vertical}auto ${margin(placement.marginsPt.bottom)} 0`);
  }
  void widthPt;
  return declarations;
}

/** Width as % of the available text width; small inline images scale with text. */
function sizeDeclarations(widthPt: number, heightPt: number, scope: RenderScope, inline: boolean): string[] {
  if (!(widthPt > 0) || !(heightPt > 0)) return [];
  if (inline && heightPt <= scope.ctx.baseSizePt * 2.2) {
    return [`height:${emOf(heightPt, scope.ctx.baseSizePt)}`, "width:auto", "vertical-align:middle"];
  }
  // The real size on paper, shrinking only when the screen (or an indented
  // paragraph, a table cell) is narrower.
  return [`width:${round(widthPt, 2)}pt`, "max-width:100%", "height:auto"];
}

interface PictureOptions {
  widthPt: number;
  heightPt: number;
  alt: string;
  crop?: { l: number; t: number; r: number; b: number };
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
  placement: Placement;
  href?: string;
}

function pictureHtml(resource: DocxResource, options: PictureOptions, scope: RenderScope): string {
  const ctx = scope.ctx;
  ctx.stats.images += 1;
  const inline = options.placement.mode === "inline";
  const transforms: string[] = [];
  if (options.rotation) transforms.push(`rotate(${round(options.rotation, 2)}deg)`);
  if (options.flipH) transforms.push("scaleX(-1)");
  if (options.flipV) transforms.push("scaleY(-1)");
  const src = escapeHtml(resourceSrc(resource, scope));
  const alt = escapeHtml(options.alt);
  let html: string;
  const crop = options.crop;
  if (crop && (crop.l || crop.t || crop.r || crop.b) && options.widthPt > 0 && options.heightPt > 0) {
    // The visible window keeps the cropped aspect ratio; the image inside is
    // scaled up and shifted so only the cropped area shows.
    const visibleW = 1 - crop.l - crop.r;
    const visibleH = 1 - crop.t - crop.b;
    const outer = [
      ...sizeDeclarations(options.widthPt, options.heightPt, scope, false),
      "display:inline-block", "overflow:hidden", "position:relative",
      `aspect-ratio:${round(options.widthPt, 2)}/${round(options.heightPt, 2)}`,
      ...placementDeclarations(options.placement, options.widthPt, scope),
      ...(transforms.length ? [`transform:${transforms.join(" ")}`] : []),
    ].filter((declaration) => declaration !== "height:auto");
    const innerDeclarations = [
      "position:absolute", "max-width:none",
      `width:${round(100 / visibleW, 3)}%`, `height:${round(100 / visibleH, 3)}%`,
      `left:${round((-crop.l / visibleW) * 100, 3)}%`, `top:${round((-crop.t / visibleH) * 100, 3)}%`,
    ];
    html = `<span class="docx-crop ${ctx.css.classFor(outer)}"><img src="${src}" alt="${alt}" class="${ctx.css.classFor(innerDeclarations)}" /></span>`;
  } else {
    const declarations = [
      ...sizeDeclarations(options.widthPt, options.heightPt, scope, inline),
      ...placementDeclarations(options.placement, options.widthPt, scope),
      ...(transforms.length ? [`transform:${transforms.join(" ")}`] : []),
    ];
    const absolute = options.placement.absolute;
    if (absolute) declarations.push(`--docx-x:${round(absolute.xPt, 2)}pt`, `--docx-y:${round(absolute.yPt, 2)}pt`);
    const className = [options.placement.fullPage ? "docx-fullpage" : "", absolute ? `docx-abs${options.placement.behind ? " docx-behind" : ""}` : "", ctx.css.classFor(declarations)].filter(Boolean).join(" ");
    if (options.placement.fullPage) ctx.fullPageSections.add(scope.section.index);
    html = `<img src="${src}" alt="${alt}"${className ? ` class="${className}"` : ""} />`;
  }
  return options.href ? `<a href="${escapeHtml(options.href)}">${html}</a>` : html;
}

function cropOf(blipFill: Element | undefined) {
  const rect = child(blipFill, "srcRect");
  if (!rect) return undefined;
  const value = (name: string) => Math.max(-0.5, Math.min(0.9, (numAttr(rect, name) ?? 0) / 100000));
  return { l: value("l"), t: value("t"), r: value("r"), b: value("b") };
}

function transformOf(spPr: Element | undefined) {
  const xfrm = child(spPr, "xfrm");
  return {
    rotation: (numAttr(xfrm, "rot") ?? 0) / 60000,
    flipH: attr(xfrm, "flipH") === "1",
    flipV: attr(xfrm, "flipV") === "1",
  };
}

function hyperlinkOf(docPr: Element | undefined, scope: RenderScope): string | undefined {
  const click = child(docPr, "hlinkClick");
  const relationship = scope.rels.get(attr(click, "id") ?? "");
  return relationship?.external ? relationship.target : undefined;
}

// ----- text boxes -------------------------------------------------------------

interface BoxStyle {
  background?: string;
  border?: string;
  paddingPt: [number, number, number, number];
}

function drawingBoxStyle(spPr: Element | undefined, bodyPr: Element | undefined, scope: RenderScope): BoxStyle {
  const theme = scope.ctx.theme;
  const fill = child(spPr, "solidFill");
  const line = child(spPr, "ln");
  let border: string | undefined;
  if (line && !child(line, "noFill")) {
    const color = resolveDrawingColor(theme, child(line, "solidFill")) ?? "#000000";
    const width = emuToPt(numAttr(line, "w") ?? 9525);
    border = `${round(Math.max(0.25, width), 2)}pt solid ${color}`;
  } else if (!line && spPr && !child(spPr, "noFill") && !fill) {
    border = undefined;
  }
  const inset = (name: string, fallback: number) => emuToPt(numAttr(bodyPr, name) ?? fallback);
  return {
    background: fill ? resolveDrawingColor(theme, fill) : undefined,
    border,
    paddingPt: [inset("tIns", 45720), inset("rIns", 91440), inset("bIns", 45720), inset("lIns", 91440)],
  };
}

function vmlBoxStyle(shape: Element, textbox: Element | undefined): BoxStyle {
  const filled = attr(shape, "filled");
  const stroked = attr(shape, "stroked");
  const fillColor = attr(shape, "fillcolor");
  const strokeColor = attr(shape, "strokecolor") ?? "#000000";
  const strokeWeight = cssLengthToPt(attr(shape, "strokeweight")) ?? 0.75;
  const insets = (attr(textbox, "inset") ?? "7.2pt,3.6pt,7.2pt,3.6pt").split(",").map((value) => cssLengthToPt(value.trim()) ?? 0);
  const color = (value: string | undefined) => {
    const match = /#?([0-9a-f]{6}|[0-9a-f]{3})/i.exec(value ?? "");
    return match ? `#${match[1]}` : value && /^[a-z]+$/i.test(value) ? value : undefined;
  };
  return {
    background: filled === "f" || filled === "false" ? undefined : color(fillColor),
    border: stroked === "f" || stroked === "false" ? undefined : `${round(strokeWeight, 2)}pt solid ${color(strokeColor) ?? "#000"}`,
    paddingPt: [insets[1] ?? 3.6, insets[2] ?? 7.2, insets[3] ?? 3.6, insets[0] ?? 7.2],
  };
}

async function textBoxSpec(content: Element, widthPt: number, heightPt: number, placement: Placement, box: BoxStyle, scope: RenderScope): Promise<BlockSpec> {
  const ctx = scope.ctx;
  ctx.stats.textBoxes += 1;
  const innerWidth = Math.max(36, (widthPt || scope.widthPt) - box.paddingPt[1] - box.paddingPt[3]);
  const innerScope: RenderScope = { ...scope, mode: scope.mode === "header" ? "header" : "textbox", cell: undefined, widthPt: Math.min(scope.widthPt, innerWidth) };
  const savedFields = ctx.fieldStack;
  ctx.fieldStack = [];
  const specs = await renderNodes(children(content), innerScope, { sectionIndex: () => scope.section.index });
  ctx.fieldStack = savedFields;
  const blocks = finalizeBlocks(specs, ctx, { keepTrailingSpace: false });
  const declarations: string[] = [
    `padding:${box.paddingPt.map((value) => emOf(value, ctx.baseSizePt)).join(" ")}`,
  ];
  if (box.background) declarations.push(`background-color:${box.background}`);
  if (box.border) declarations.push(`border:${box.border}`);
  const percent = widthPt > 0 ? Math.min(100, (widthPt / scope.widthPt) * 100) : 100;
  const width = widthPt > 0 ? [`width:${round(widthPt, 2)}pt`, "max-width:100%"] : ["width:100%"];
  if (placement.mode === "float") {
    declarations.push(`float:${placement.side}`, ...width, "box-sizing:border-box", placement.side === "left" ? "margin:0.3em 1em 0.5em 0" : "margin:0.3em 0 0.5em 1em");
  } else if (percent < 98) {
    declarations.push(...width, "box-sizing:border-box");
    if (placement.align === "center") declarations.push("margin-left:auto", "margin-right:auto");
    else if (placement.align === "right") declarations.push("margin-left:auto");
  }
  if (heightPt > 0 && placement.mode !== "inline") declarations.push(`min-height:${emOf(Math.min(heightPt, 400), ctx.baseSizePt)}`);
  const noteKeys = blocks.flatMap((block) => block.noteKeys);
  const html = blocks.map((block) => block.html).join("");
  return {
    kind: "raw",
    build: (extra) => `<div class="docx-textbox ${ctx.css.classFor(declarations)} ${extra}">${html}</div>`,
    marginSizePt: ctx.baseSizePt,
    text: blocks.map((block) => block.text).join("\n"),
    sectionIndex: scope.section.index,
    noteKeys,
    hasImage: blocks.some((block) => block.hasImage),
  };
}

// ----- DrawingML --------------------------------------------------------------

async function renderPicture(pic: Element, widthPt: number, heightPt: number, alt: string, placement: Placement, href: string | undefined, scope: RenderScope): Promise<string | null> {
  const blipFill = child(pic, "blipFill");
  const blip = child(blipFill, "blip");
  const resource = await imageResource(attr(blip, "embed"), scope);
  if (!resource) {
    if (attr(blip, "link")) scope.ctx.warnings.add("Imagem vinculada externamente (nao incorporada) foi omitida.");
    return null;
  }
  return pictureHtml(resource, { widthPt, heightPt, alt, crop: cropOf(blipFill), ...transformOf(child(pic, "spPr")), placement, href }, scope);
}

async function renderGraphic(container: Element, scope: RenderScope): Promise<DrawingResult> {
  const ctx = scope.ctx;
  const extent = child(container, "extent");
  const widthPt = emuToPt(numAttr(extent, "cx") ?? 0);
  const heightPt = emuToPt(numAttr(extent, "cy") ?? 0);
  const docPr = child(container, "docPr");
  if (attr(docPr, "hidden") === "1" || attr(docPr, "hidden") === "true") return { blocks: [] };
  const alt = (attr(docPr, "descr") || attr(docPr, "title") || "").trim();
  const placement = anchorPlacement(container, widthPt, scope);
  // Full-page pictures behind the text are page backgrounds/watermarks.
  if (placement.behind && widthPt > scope.section.pageWidthPt * 0.8 && heightPt > scope.section.pageHeightPt * 0.6) return { blocks: [] };
  const graphicData = path(container, "graphic", "graphicData");
  const href = hyperlinkOf(docPr, scope);
  const content = children(graphicData)[0];
  if (!content) return { blocks: [] };

  switch (content.localName) {
    case "pic": {
      const html = await renderPicture(content, widthPt, heightPt, alt, placement, href, scope);
      return { inline: html ?? undefined, blocks: [] };
    }
    case "wsp":
      return renderWordShape(content, widthPt, heightPt, alt, placement, scope);
    case "wgp":
    case "wpc":
    case "lockedCanvas":
      return renderGroup(content, widthPt, heightPt, placement, scope, alt);
    case "chart": {
      const relationship = scope.rels.get(attr(content, "id") ?? "");
      if (!relationship || relationship.external) return { blocks: [] };
      const svg = await renderChart(relationship.target, widthPt, heightPt, scope);
      if (!svg) return { blocks: [] };
      ctx.stats.charts += 1;
      return { inline: wrapSvg(svg, widthPt, heightPt, placement, scope, alt), blocks: [] };
    }
    case "relIds": {
      // SmartArt: render its pre-laid-out drawing part, or its text.
      const svg = await renderDiagramDrawing(content, widthPt, heightPt, scope);
      if (svg) {
        ctx.stats.shapes += 1;
        return { inline: wrapSvg(svg, widthPt, heightPt, placement, scope, alt), blocks: [] };
      }
      return { blocks: [] };
    }
    default: {
      // Unknown graphic (ink, 3D model...): any embedded picture is better than nothing.
      const blip = content.localName === "blip" ? content : firstDescendant(content, "blip");
      const resource = await imageResource(attr(blip, "embed"), scope);
      if (resource) return { inline: pictureHtml(resource, { widthPt, heightPt, alt, placement, href }, scope), blocks: [] };
      return { blocks: [] };
    }
  }
}

function wrapSvg(svg: string, widthPt: number, heightPt: number, placement: Placement, scope: RenderScope, alt: string): string {
  const declarations = [...sizeDeclarations(widthPt, heightPt, scope, false), ...placementDeclarations(placement, widthPt, scope)];
  if (placement.mode === "inline") declarations.push("display:inline-block", "vertical-align:bottom");
  const className = scope.ctx.css.classFor(declarations);
  const label = alt ? ` role="img" aria-label="${escapeHtml(alt)}"` : "";
  return svg.replace(/^<svg\b/, `<svg class="docx-svg ${className}"${label}`);
}

async function renderWordShape(shape: Element, widthPt: number, heightPt: number, alt: string, placement: Placement, scope: RenderScope): Promise<DrawingResult> {
  const textbox = path(shape, "txbx", "txbxContent");
  const spPr = child(shape, "spPr");
  const preset = attr(child(spPr, "prstGeom"), "prst");
  // Text in a non-rectangular shape (flowchart, callout, arrow) keeps its outline as SVG.
  if (textbox && ((preset && !["rect", "roundRect", "textBox", "flowChartProcess", "flowChartAlternateProcess"].includes(preset)) || child(spPr, "custGeom"))) {
    const svg = renderShapeGroup([{ kind: "shape", element: shape, xPt: 0, yPt: 0, widthPt, heightPt }], widthPt, heightPt, scope);
    if (svg) {
      scope.ctx.stats.shapes += 1;
      return { inline: wrapSvg(svg, widthPt, heightPt, placement, scope, alt), blocks: [] };
    }
  }
  if (textbox) {
    const spec = await textBoxSpec(textbox, widthPt, heightPt, placement, drawingBoxStyle(spPr, child(shape, "bodyPr"), scope), scope);
    if (placement.mode === "inline") {
      // An inline text box sits in the line; keep it as a block after the paragraph.
      return { blocks: [spec] };
    }
    return { blocks: [spec] };
  }
  const blip = path(spPr, "blipFill", "blip");
  if (blip) {
    const resource = await imageResource(attr(blip, "embed"), scope);
    if (resource) return { inline: pictureHtml(resource, { widthPt, heightPt, alt, placement }, scope), blocks: [] };
  }
  // A plain shape (line, arrow, rectangle, flowchart box...): draw it.
  const svg = renderShapeGroup([{ kind: "shape", element: shape, xPt: 0, yPt: 0, widthPt, heightPt }], widthPt, heightPt, scope);
  if (svg) {
    scope.ctx.stats.shapes += 1;
    return { inline: wrapSvg(svg, widthPt, heightPt, placement, scope, alt), blocks: [] };
  }
  return { blocks: [] };
}

/** Flattens a group into positioned items in points. */
function collectGroupItems(group: Element, offsetX: number, offsetY: number, scaleX: number, scaleY: number, items: ShapeItem[]) {
  const groupProps = child(group, "grpSpPr");
  const xfrm = child(groupProps, "xfrm");
  const chOff = child(xfrm, "chOff");
  const chExt = child(xfrm, "chExt");
  const ext = child(xfrm, "ext");
  const off = child(xfrm, "off");
  let innerScaleX = scaleX;
  let innerScaleY = scaleY;
  let innerOffsetX = offsetX;
  let innerOffsetY = offsetY;
  if (chExt && ext && group.localName !== "wgp" && group.localName !== "wpc") {
    const sx = (numAttr(ext, "cx") ?? 1) / Math.max(1, numAttr(chExt, "cx") ?? 1);
    const sy = (numAttr(ext, "cy") ?? 1) / Math.max(1, numAttr(chExt, "cy") ?? 1);
    innerOffsetX = offsetX + ((numAttr(off, "x") ?? 0) - (numAttr(chOff, "x") ?? 0) * sx) * scaleX;
    innerOffsetY = offsetY + ((numAttr(off, "y") ?? 0) - (numAttr(chOff, "y") ?? 0) * sy) * scaleY;
    innerScaleX = scaleX * sx;
    innerScaleY = scaleY * sy;
  } else if (chExt && (group.localName === "wgp" || group.localName === "wpc")) {
    innerOffsetX = offsetX - (numAttr(chOff, "x") ?? 0) * scaleX;
    innerOffsetY = offsetY - (numAttr(chOff, "y") ?? 0) * scaleY;
  }
  for (const node of children(group)) {
    if (node.localName === "grpSp") {
      collectGroupItems(node, innerOffsetX, innerOffsetY, innerScaleX, innerScaleY, items);
      continue;
    }
    if (!["wsp", "pic", "sp", "cxnSp", "graphicFrame"].includes(node.localName)) continue;
    const nodeXfrm = child(child(node, "spPr"), "xfrm") ?? child(child(node, "grpSpPr"), "xfrm") ?? child(node, "xfrm");
    const nodeOff = child(nodeXfrm, "off");
    const nodeExt = child(nodeXfrm, "ext");
    items.push({
      kind: node.localName === "pic" ? "picture" : node.localName === "graphicFrame" ? "frame" : "shape",
      element: node,
      xPt: emuToPt(innerOffsetX + (numAttr(nodeOff, "x") ?? 0) * innerScaleX),
      yPt: emuToPt(innerOffsetY + (numAttr(nodeOff, "y") ?? 0) * innerScaleY),
      widthPt: emuToPt((numAttr(nodeExt, "cx") ?? 0) * innerScaleX),
      heightPt: emuToPt((numAttr(nodeExt, "cy") ?? 0) * innerScaleY),
    });
  }
}

async function renderGroup(group: Element, widthPt: number, heightPt: number, placement: Placement, scope: RenderScope, alt: string): Promise<DrawingResult> {
  const items: ShapeItem[] = [];
  const xfrm = child(child(group, "grpSpPr"), "xfrm");
  const chExt = child(xfrm, "chExt");
  const scaleX = chExt ? (widthPt * 12700) / Math.max(1, numAttr(chExt, "cx") ?? 1) : 1;
  const scaleY = chExt ? (heightPt * 12700) / Math.max(1, numAttr(chExt, "cy") ?? 1) : 1;
  collectGroupItems(group, 0, 0, scaleX, scaleY, items);
  // Resolve pictures inside the group to resources for the SVG renderer.
  for (const item of items) {
    if (item.kind === "picture") {
      const blip = firstDescendant(item.element, "blip");
      const resource = await imageResource(attr(blip, "embed"), scope);
      if (resource) item.imageSrc = resourceSrc(resource, scope);
    } else if (item.kind === "shape") {
      const blip = path(child(item.element, "spPr"), "blipFill", "blip");
      if (blip) {
        const resource = await imageResource(attr(blip, "embed"), scope);
        if (resource) item.imageSrc = resourceSrc(resource, scope);
      }
    }
  }
  const svg = renderShapeGroup(items, widthPt, heightPt, scope);
  if (svg) {
    scope.ctx.stats.shapes += 1;
    return { inline: wrapSvg(svg, widthPt, heightPt, placement, scope, alt), blocks: [] };
  }
  return { blocks: [] };
}

// ----- VML --------------------------------------------------------------------

async function renderVmlShape(shape: Element, scope: RenderScope, wrapperWidthPt?: number): Promise<DrawingResult> {
  const style = parseVmlStyle(attr(shape, "style"));
  if (style.get("visibility") === "hidden" || style.get("display") === "none") return { blocks: [] };
  const widthPt = cssLengthToPt(style.get("width")) ?? wrapperWidthPt ?? 0;
  const heightPt = cssLengthToPt(style.get("height")) ?? 0;
  const wrap = attr(firstDescendant(shape, "wrap"), "type");
  const placement = vmlPlacement(style, wrap, widthPt, scope);
  const imageData = child(shape, "imagedata");
  const textbox = path(child(shape, "textbox"), "txbxContent");
  const alt = (attr(shape, "alt") || attr(imageData, "title") || "").trim();
  if (imageData) {
    const resource = await imageResource(attr(imageData, "id") ?? attr(imageData, "relid") ?? attr(imageData, "pict"), scope);
    if (resource) {
      if (placement.behind && widthPt > scope.section.pageWidthPt * 0.8) return { blocks: [] };
      const crop = {
        l: vmlFraction(attr(imageData, "cropleft")),
        t: vmlFraction(attr(imageData, "croptop")),
        r: vmlFraction(attr(imageData, "cropright")),
        b: vmlFraction(attr(imageData, "cropbottom")),
      };
      const rotation = Number(style.get("rotation") ?? 0) || 0;
      return { inline: pictureHtml(resource, { widthPt, heightPt, alt, crop, rotation, flipH: (style.get("flip") ?? "").includes("x"), flipV: (style.get("flip") ?? "").includes("y"), placement }, scope), blocks: [] };
    }
  }
  if (textbox) {
    return { blocks: [await textBoxSpec(textbox, widthPt, heightPt, placement, vmlBoxStyle(shape, child(shape, "textbox")), scope)] };
  }
  // A text path (WordArt) is text, keep it.
  const textPath = child(shape, "textpath");
  const wordArt = attr(textPath, "string");
  if (wordArt) {
    return { inline: `<span class="docx-wordart">${escapeHtml(wordArt)}</span>`, blocks: [] };
  }
  // Horizontal rules from HTML pasted into Word.
  if (attr(shape, "hr") === "t" || attr(shape, "hr") === "true") {
    const color = vmlColor(attr(shape, "fillcolor")) ?? "#A0A0A0";
    const align = attr(shape, "hralign");
    const declarations = [`border:0`, `border-top:${round(Math.max(0.75, heightPt || 1.5))}pt solid ${color}`, "margin:0.5em 0"];
    const percent = Number(attr(shape, "hrpct") ?? 0);
    if (percent > 0 && percent < 1000) declarations.push(`width:${round(percent / 10)}%`);
    if (align === "center") declarations.push("margin-left:auto", "margin-right:auto");
    else if (align === "right") declarations.push("margin-left:auto", "margin-right:0");
    return { blocks: [{ kind: "raw", build: () => `<hr class="docx-hr ${scope.ctx.css.classFor(declarations)}"/>`, marginSizePt: scope.ctx.baseSizePt, text: "", sectionIndex: scope.section.index, noteKeys: [], hasImage: false }] };
  }
  const svg = vmlGeometrySvg(shape, widthPt, heightPt);
  if (svg) {
    scope.ctx.stats.shapes += 1;
    return { inline: wrapSvg(svg.svg, svg.widthPt, svg.heightPt, placement, scope, alt), blocks: [] };
  }
  return { blocks: [] };
}

const VML_NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#FFFFFF", red: "#FF0000", green: "#008000", blue: "#0000FF", yellow: "#FFFF00",
  gray: "#808080", grey: "#808080", silver: "#C0C0C0", navy: "#000080", maroon: "#800000", purple: "#800080",
  teal: "#008080", olive: "#808000", lime: "#00FF00", aqua: "#00FFFF", fuchsia: "#FF00FF", windowText: "#000000", window: "#FFFFFF",
};

function vmlColor(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim().split(/\s+/)[0]!;
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(value)) return `#${[...value.slice(1)].map((c) => c + c).join("")}`.toUpperCase();
  return VML_NAMED_COLORS[value] ?? VML_NAMED_COLORS[value.toLowerCase()];
}

function vmlOn(value: string | undefined, fallback: boolean) {
  if (value === undefined) return fallback;
  return !(value === "f" || value === "false" || value === "0");
}

/** Plain VML rectangles, ovals and lines (old Word drawings, text-less boxes). */
function vmlGeometrySvg(shape: Element, widthPt: number, heightPt: number): { svg: string; widthPt: number; heightPt: number } | null {
  const fillNode = child(shape, "fill");
  const strokeNode = child(shape, "stroke");
  const filled = vmlOn(attr(shape, "filled"), true) && vmlOn(attr(fillNode, "on"), true);
  const stroked = vmlOn(attr(shape, "stroked"), true) && vmlOn(attr(strokeNode, "on"), true);
  const fill = filled ? vmlColor(attr(shape, "fillcolor") ?? attr(fillNode, "color")) ?? "#FFFFFF" : "none";
  const stroke = stroked ? vmlColor(attr(shape, "strokecolor") ?? attr(strokeNode, "color")) ?? "#000000" : "none";
  const weight = cssLengthToPt(attr(shape, "strokeweight") ?? attr(strokeNode, "weight")) ?? 0.75;
  const opacity = vmlFraction(attr(fillNode, "opacity")) || undefined;
  const dash = attr(strokeNode, "dashstyle");
  const dashArray = dash && dash !== "solid" ? ` stroke-dasharray="${dash.includes("dot") && !dash.includes("dash") ? `${round(weight)},${round(weight * 2)}` : `${round(weight * 4)},${round(weight * 3)}`}"` : "";
  const paint = `fill="${fill}"${opacity !== undefined && fill !== "none" ? ` fill-opacity="${round(opacity)}"` : ""} stroke="${stroke}" stroke-width="${round(weight)}"${dashArray}`;
  const pad = weight;
  if (shape.localName === "line") {
    const parse = (value: string | undefined) => (value ?? "0,0").split(",").map((part) => cssLengthToPt(part.trim()) ?? 0);
    const [x1 = 0, y1 = 0] = parse(attr(shape, "from"));
    const [x2 = 0, y2 = 0] = parse(attr(shape, "to"));
    const w = Math.max(Math.abs(x2 - x1), 0.1);
    const h = Math.max(Math.abs(y2 - y1), 0.1);
    const ox = Math.min(x1, x2);
    const oy = Math.min(y1, y2);
    if (stroke === "none") return null;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${round(-pad)} ${round(-pad)} ${round(w + pad * 2)} ${round(h + pad * 2)}" width="${round(w + pad * 2)}pt" height="${round(h + pad * 2)}pt"><line x1="${round(x1 - ox)}" y1="${round(y1 - oy)}" x2="${round(x2 - ox)}" y2="${round(y2 - oy)}" stroke="${stroke}" stroke-width="${round(weight)}"${dashArray}/></svg>`;
    return { svg, widthPt: w + pad * 2, heightPt: h + pad * 2 };
  }
  if (widthPt <= 0 || heightPt <= 0) return null;
  if (fill === "none" && stroke === "none") return null;
  let body: string;
  if (shape.localName === "oval") body = `<ellipse cx="${round(widthPt / 2)}" cy="${round(heightPt / 2)}" rx="${round(widthPt / 2)}" ry="${round(heightPt / 2)}" ${paint}/>`;
  else if (shape.localName === "roundrect") {
    const arc = vmlFraction(attr(shape, "arcsize")) || 0.2;
    const radius = (Math.min(widthPt, heightPt) * arc) / 2;
    body = `<rect width="${round(widthPt)}" height="${round(heightPt)}" rx="${round(radius)}" ${paint}/>`;
  } else if (shape.localName === "rect") body = `<rect width="${round(widthPt)}" height="${round(heightPt)}" ${paint}/>`;
  else return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${round(-pad / 2)} ${round(-pad / 2)} ${round(widthPt + pad)} ${round(heightPt + pad)}" width="${round(widthPt + pad)}pt" height="${round(heightPt + pad)}pt">${body}</svg>`;
  return { svg, widthPt: widthPt + pad, heightPt: heightPt + pad };
}

function vmlFraction(value: string | undefined): number {
  if (!value) return 0;
  // Either "0.1" or "6554f" (fixed point, 1/65536).
  const fixed = /^(-?\d+)f$/.exec(value);
  if (fixed) return Number(fixed[1]) / 65536;
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/** VML path syntax (m, l, c, x, e, t, r, v, qx, qy, nf, ns...) → SVG path data. */
function vmlPathToSvg(raw: string, map: (x: number, y: number) => [number, number]): string {
  const tokens = raw.match(/[a-z]+|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  let index = 0;
  let command = "";
  let current: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  let d = "";
  const number = () => Number(tokens[index++] ?? 0);
  const isNumber = () => index < tokens.length && /^-?\d*\.?\d/.test(tokens[index]!);
  const point = (x: number, y: number) => map(x, y).map((value) => round(value, 2)).join(" ");
  while (index < tokens.length) {
    if (!isNumber()) {
      command = tokens[index++]!.toLowerCase();
      if (command === "x") {
        d += "Z";
        current = start;
        continue;
      }
      if (command === "e" || command === "nf" || command === "ns") continue;
    }
    if (!isNumber()) continue;
    switch (command) {
      case "m": current = [number(), number()]; start = current; d += `M${point(...current)}`; break;
      case "t": current = [current[0] + number(), current[1] + number()]; start = current; d += `M${point(...current)}`; break;
      case "l": current = [number(), number()]; d += `L${point(...current)}`; break;
      case "r": current = [current[0] + number(), current[1] + number()]; d += `L${point(...current)}`; break;
      case "c": {
        const a: [number, number] = [number(), number()];
        const b: [number, number] = [number(), number()];
        current = [number(), number()];
        d += `C${point(...a)} ${point(...b)} ${point(...current)}`;
        break;
      }
      case "v": {
        const a: [number, number] = [current[0] + number(), current[1] + number()];
        const b: [number, number] = [current[0] + number(), current[1] + number()];
        current = [current[0] + number(), current[1] + number()];
        d += `C${point(...a)} ${point(...b)} ${point(...current)}`;
        break;
      }
      case "qx":
      case "qy": {
        const target: [number, number] = [number(), number()];
        const corner: [number, number] = command === "qx" ? [target[0], current[1]] : [current[0], target[1]];
        d += `Q${point(...corner)} ${point(...target)}`;
        current = target;
        break;
      }
      default:
        index += 1; // unknown command arguments
    }
  }
  return d;
}

function vmlPair(raw: string | undefined, fallback: [number, number]): [number, number] {
  if (!raw) return fallback;
  const [a, b] = raw.split(",").map((part) => Number.parseFloat(part.trim()));
  return [Number.isFinite(a) ? a! : fallback[0], Number.isFinite(b) ? b! : fallback[1]];
}

/**
 * A VML group is one picture in its own coordinate space (coordsize /
 * coordorigin): PDF→Word converters build drawings out of dozens of image
 * tiles and lines this way. Draw it as one SVG.
 */
async function renderVmlGroup(group: Element, scope: RenderScope): Promise<DrawingResult> {
  const style = parseVmlStyle(attr(group, "style"));
  if (style.get("visibility") === "hidden" || style.get("display") === "none") return { blocks: [] };
  const widthPt = cssLengthToPt(style.get("width")) ?? 0;
  const heightPt = cssLengthToPt(style.get("height")) ?? 0;
  if (widthPt <= 0 || heightPt <= 0) return { blocks: [] };
  const parts: string[] = [];
  let drawn = 0;
  const visitGroup = async (node: Element, transform: (x: number, y: number) => [number, number], scale: [number, number]) => {
    const [originX, originY] = vmlPair(attr(node, "coordorigin"), [0, 0]);
    const nodeStyle = parseVmlStyle(attr(node, "style"));
    const [sizeX, sizeY] = vmlPair(attr(node, "coordsize"), [1000, 1000]);
    for (const item of children(node)) {
      if (item.localName === "AlternateContent") {
        for (const inner of alternateContentChildren(item)) await visitItem(inner);
        continue;
      }
      await visitItem(item);
    }
    async function visitItem(item: Element) {
      const itemStyle = parseVmlStyle(attr(item, "style"));
      if (itemStyle.get("visibility") === "hidden") return;
      const left = Number.parseFloat(itemStyle.get("left") ?? "0") || 0;
      const top = Number.parseFloat(itemStyle.get("top") ?? "0") || 0;
      const width = Number.parseFloat(itemStyle.get("width") ?? "0") || 0;
      const height = Number.parseFloat(itemStyle.get("height") ?? "0") || 0;
      const local = (x: number, y: number) => transform(x - originX, y - originY);
      void nodeStyle; void sizeX; void sizeY;
      const stroked = vmlOn(attr(item, "stroked"), true) && vmlOn(attr(child(item, "stroke"), "on"), true);
      const filled = vmlOn(attr(item, "filled"), true) && vmlOn(attr(child(item, "fill"), "on"), true);
      const strokeColor = stroked ? vmlColor(attr(item, "strokecolor") ?? attr(child(item, "stroke"), "color")) ?? "#000000" : "none";
      const fillColor = filled ? vmlColor(attr(item, "fillcolor") ?? attr(child(item, "fill"), "color")) ?? "#FFFFFF" : "none";
      const weight = cssLengthToPt(attr(item, "strokeweight")) ?? 0.75;
      const paint = (fill: boolean) => `fill="${fill ? fillColor : "none"}" stroke="${strokeColor}" stroke-width="${round(weight, 2)}"`;
      switch (item.localName) {
        case "group": {
          const [gx, gy] = vmlPair(attr(item, "coordorigin"), [0, 0]);
          const [gw, gh] = vmlPair(attr(item, "coordsize"), [width || 1000, height || 1000]);
          const sx = (width || gw) / (gw || 1);
          const sy = (height || gh) / (gh || 1);
          await visitGroup(item, (x, y) => local(left + (x + gx - gx) * sx, top + (y + gy - gy) * sy), [scale[0] * sx, scale[1] * sy]);
          return;
        }
        case "line": {
          if (strokeColor === "none") return;
          const [x1, y1] = local(...vmlPair(attr(item, "from"), [0, 0]));
          const [x2, y2] = local(...vmlPair(attr(item, "to"), [0, 0]));
          parts.push(`<line x1="${round(x1, 2)}" y1="${round(y1, 2)}" x2="${round(x2, 2)}" y2="${round(y2, 2)}" stroke="${strokeColor}" stroke-width="${round(weight, 2)}"/>`);
          drawn += 1;
          return;
        }
        case "rect":
        case "roundrect":
        case "oval":
        case "shape":
        case "image":
        case "polyline": {
          const [x1, y1] = local(left, top);
          const [x2, y2] = local(left + width, top + height);
          const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
          const imageData = child(item, "imagedata");
          if (imageData || item.localName === "image") {
            const resource = await imageResource(attr(imageData ?? item, "id") ?? attr(imageData ?? item, "relid") ?? attr(item, "src"), scope);
            if (resource) {
              parts.push(`<image x="${round(box.x, 2)}" y="${round(box.y, 2)}" width="${round(box.w, 2)}" height="${round(box.h, 2)}" preserveAspectRatio="none" href="${escapeHtml(resourceSrc(resource, scope))}"/>`);
              drawn += 1;
            }
            return;
          }
          if (item.localName === "oval") parts.push(`<ellipse cx="${round(box.x + box.w / 2, 2)}" cy="${round(box.y + box.h / 2, 2)}" rx="${round(box.w / 2, 2)}" ry="${round(box.h / 2, 2)}" ${paint(true)}/>`);
          else if (item.localName === "rect" || item.localName === "roundrect") parts.push(`<rect x="${round(box.x, 2)}" y="${round(box.y, 2)}" width="${round(box.w, 2)}" height="${round(box.h, 2)}"${item.localName === "roundrect" ? ` rx="${round(Math.min(box.w, box.h) * (vmlFraction(attr(item, "arcsize")) || 0.2) / 2, 2)}"` : ""} ${paint(true)}/>`);
          else if (item.localName === "polyline") {
            const numbers = (attr(item, "points") ?? "").split(/[\s,]+/).map((value) => cssLengthToPt(value) ?? Number.parseFloat(value)).filter((value) => Number.isFinite(value));
            const points: string[] = [];
            for (let index = 0; index + 1 < numbers.length; index += 2) points.push(local(numbers[index]!, numbers[index + 1]!).map((value) => round(value, 2)).join(","));
            if (points.length > 1) parts.push(`<polyline points="${points.join(" ")}" ${paint(false)}/>`);
          } else {
            const pathData = attr(item, "path") ?? attr(child(item, "path"), "v");
            if (pathData) {
              const [ox, oy] = vmlPair(attr(item, "coordorigin"), [0, 0]);
              const [cw, ch] = vmlPair(attr(item, "coordsize"), [width || 1000, height || 1000]);
              const d = vmlPathToSvg(pathData, (x, y) => local(left + ((x - ox) / (cw || 1)) * width, top + ((y - oy) / (ch || 1)) * height));
              if (d) parts.push(`<path d="${d}" ${paint(/[xX]/.test(pathData) && filled)}/>`);
            } else if (fillColor !== "none" || strokeColor !== "none") {
              parts.push(`<rect x="${round(box.x, 2)}" y="${round(box.y, 2)}" width="${round(box.w, 2)}" height="${round(box.h, 2)}" ${paint(true)}/>`);
            }
          }
          const textbox = path(child(item, "textbox"), "txbxContent");
          if (textbox) parts.push(wordContentSvgText(textbox, [box.x + 7.2, box.y + 3.6, box.x + box.w - 7.2, box.y + box.h - 3.6], "t", scope));
          const textPath = attr(child(item, "textpath"), "string");
          if (textPath) parts.push(`<text x="${round(box.x + box.w / 2, 2)}" y="${round(box.y + box.h * 0.8, 2)}" text-anchor="middle" font-size="${round(box.h * 0.8, 2)}" textLength="${round(box.w, 2)}" lengthAdjust="spacingAndGlyphs" fill="${fillColor === "none" ? "#000" : fillColor}">${escapeHtml(textPath)}</text>`);
          drawn += 1;
          return;
        }
        default:
          return;
      }
    }
  };
  const [rootX, rootY] = vmlPair(attr(group, "coordorigin"), [0, 0]);
  const [rootW, rootH] = vmlPair(attr(group, "coordsize"), [widthPt, heightPt]);
  void rootX; void rootY;
  const sx = widthPt / (rootW || 1);
  const sy = heightPt / (rootH || 1);
  await visitGroup(group, (x, y) => [x * sx, y * sy], [sx, sy]);
  if (!drawn) return { blocks: [] };
  const wrap = attr(firstDescendant(group, "wrap"), "type");
  const placement = vmlPlacement(style, wrap, widthPt, scope);
  scope.ctx.stats.shapes += 1;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(widthPt, 2)} ${round(heightPt, 2)}" width="${round(widthPt, 2)}pt" height="${round(heightPt, 2)}pt" overflow="visible">${parts.join("")}</svg>`;
  return { inline: wrapSvg(svg, widthPt, heightPt, placement, scope, (attr(group, "alt") ?? "").trim()), blocks: [] };
}

async function renderVml(container: Element, scope: RenderScope): Promise<DrawingResult> {
  const result: DrawingResult = { blocks: [] };
  const inlines: string[] = [];
  const visit = async (nodes: Element[], groupWidth?: number): Promise<void> => {
    for (const item of nodes) {
      switch (item.localName) {
        case "shape":
        case "rect":
        case "roundrect":
        case "oval":
        case "image":
        case "line":
        case "polyline": {
          const rendered = await renderVmlShape(item, scope, groupWidth);
          if (rendered.inline) inlines.push(rendered.inline);
          result.blocks.push(...rendered.blocks);
          break;
        }
        case "group": {
          const rendered = await renderVmlGroup(item, scope);
          if (rendered.inline) inlines.push(rendered.inline);
          result.blocks.push(...rendered.blocks);
          break;
        }
        case "AlternateContent":
          await visit(alternateContentChildren(item), groupWidth);
          break;
        default:
          break;
      }
    }
  };
  await visit(children(container));
  // OLE objects (equations, embedded files) show their preview picture.
  if (!inlines.length && container.localName === "object") {
    const preview = descendants(container, "imagedata")[0];
    const resource = await imageResource(attr(preview, "id"), scope);
    if (resource) {
      const style = parseVmlStyle(attr(preview?.parentElement ?? undefined, "style"));
      inlines.push(pictureHtml(resource, {
        widthPt: cssLengthToPt(style.get("width")) ?? 0,
        heightPt: cssLengthToPt(style.get("height")) ?? 0,
        alt: "",
        placement: { mode: "inline", marginsPt: { top: 0, right: 0, bottom: 0, left: 0 }, behind: false },
      }, scope));
    }
  }
  if (inlines.length) result.inline = inlines.join("");
  return result;
}

// ----- entry ------------------------------------------------------------------

export async function renderDrawing(element: Element, scope: RenderScope): Promise<DrawingResult> {
  if (element.localName === "drawing") {
    const result: DrawingResult = { blocks: [] };
    const inlines: string[] = [];
    for (const container of children(element)) {
      if (container.localName !== "inline" && container.localName !== "anchor") continue;
      const rendered = await renderGraphic(container, scope);
      if (rendered.inline) inlines.push(rendered.inline);
      result.blocks.push(...rendered.blocks);
    }
    if (inlines.length) result.inline = inlines.join("");
    return result;
  }
  return renderVml(element, scope);
}
