import { OpcPackage, DocxCorruptError } from "./opc";
import { attr, children, descendants, escapeHtml, type XmlParser } from "./xml";
import { readTheme, emptyTheme } from "./theme";
import { chainRunProps, mergeRun, parseStyleSheet, type RunProps } from "./styles";
import { Numbering } from "./numbering";
import { CssRegistry, fontStack } from "./css";
import {
  collectSections,
  emptyStats,
  parseFontTable,
  parseSettings,
  type DocxResource,
  type RenderContext,
  type RenderScope,
  type SectionLayout,
} from "./context";
import { finalizeBlocks, renderNodes, type BlockSpec, type FinalBlock, type ParagraphSpec } from "./render";
import { embedFonts } from "./fonts";
import { readDocxMetadataFromPackage, type DocxMetadata } from "./metadata";
import { round, ptToMm } from "./units";
import { minOf, maxOf, pushAll } from "../arrays";

export { DocxCorruptError };

export interface DocxChapter {
  title?: string;
  html: string;
  /**
   * Blank paragraphs and page breaks trimmed from the chapter's edges. A
   * reflowable book drops them; paginated output keeps them so blank pages
   * and breaks fall exactly where Word puts them.
   */
  printBefore?: string;
  printAfter?: string;
}

export interface DocxTocEntry {
  title: string;
  chapterIndex: number;
  anchor?: string;
  level: number;
}

export interface PrintTemplates {
  header?: string;
  footer?: string;
}

export interface DocxPageSetup {
  /** The section that governs most of the document (used for headers). */
  mainSection: SectionLayout;
  sections: SectionLayout[];
  templates: {
    default: PrintTemplates;
    first?: PrintTemplates;
    even?: PrintTemplates;
  };
  titlePage: boolean;
  evenAndOddHeaders: boolean;
}

export interface DocxConversion {
  metadata: DocxMetadata & { language?: string };
  chapters: DocxChapter[];
  toc: DocxTocEntry[];
  resources: DocxResource[];
  stylesheetHref: string;
  pageSetup: DocxPageSetup;
  warnings: string[];
  stats: Record<string, number | string | boolean>;
}

export interface ConvertDocxOptions {
  parseXml: XmlParser;
  onProgress?: (progress: number, message: string) => void;
  /** Largest chapter (in characters of text) before it is split into parts. */
  maxChapterChars?: number;
}

const STYLESHEET_HREF = "styles/docx.css";

const NOTES_TITLES: Record<string, string> = {
  pt: "Notas", en: "Notes", es: "Notas", fr: "Notes", de: "Anmerkungen", it: "Note", nl: "Noten", ru: "Примечания",
};

function notesTitle(language: string | undefined) {
  return NOTES_TITLES[(language ?? "").slice(0, 2).toLowerCase()] ?? "Notes";
}

const BASE_CSS = `
p,h1,h2,h3,h4,h5,h6{margin:0;padding:0}
h1,h2,h3,h4,h5,h6{font-size:1em;font-weight:normal}
img{max-width:100%}
.docx-svg{max-width:100%;height:auto;overflow:visible}
.docx-marker{display:inline-block;text-indent:0;white-space:nowrap}
.docx-marker-tab{box-sizing:border-box;padding-right:0.25em}
.docx-tabs{white-space:pre-wrap}
.docx-rtab{display:flex;align-items:baseline}
.docx-rtab>.docx-tl{flex:0 1 auto}
.docx-rtab>.docx-leader{flex:1 1 1em;min-width:1em;margin:0 0.25em}
.docx-leader-dot{border-bottom:0.12em dotted currentColor}
.docx-leader-hyphen{border-bottom:0.08em dashed currentColor}
.docx-leader-underscore,.docx-leader-heavy{border-bottom:0.08em solid currentColor}
.docx-leader-middleDot{border-bottom:0.12em dotted currentColor;position:relative;top:-0.3em}
.docx-rtab>.docx-tr{flex:0 0 auto;text-align:right}
.docx-page-break{break-before:page;page-break-before:always;height:0;margin:0;border:0}
.docx-page-break + *{break-before:auto!important;page-break-before:auto!important}
.docx-column-break{break-before:column;height:0;margin:0}
.docx-cols{display:flex;flex-wrap:wrap;align-items:flex-start}
.docx-col{min-width:0}
.docx-break-odd{break-before:right;page-break-before:right}
.docx-break-even{break-before:left;page-break-before:left}
.docx-clear-both{clear:both}
.docx-clear-left{clear:left}
.docx-clear-right{clear:right}
.docx-table{border-collapse:collapse;margin-top:0;margin-bottom:0}
.docx-table td,.docx-table th{vertical-align:top;text-align:inherit;font-weight:inherit}
.docx-table p{margin:0}
.docx-spacer{border:0;padding:0}
.docx-textbox{margin:0.4em 0;overflow-wrap:break-word}
.docx-box{margin:0}
.docx-crop img{display:block}
.docx-dropcap{display:block}
.docx-math{margin:0.5em 0;text-align:center}
math[display="block"]{display:block;margin:0.4em 0;text-align:center}
math.docx-math-left{text-align:left}
math.docx-math-right{text-align:right}
a.docx-noteref{text-decoration:none}
.docx-footnotes{margin-top:2em;font-size:0.88em}
.docx-footnotes hr{width:30%;margin:0 0 0.6em 0;border:0;border-top:1px solid currentColor;opacity:0.5}
aside.docx-footnote{margin:0 0 0.4em 0}
aside.docx-footnote p{margin:0}
.docx-noteback{text-decoration:none;margin-right:0.3em}
.docx-wordart{font-weight:bold;font-size:1.6em}
.docx-section{display:block}
`;

function toPt(pt: number) {
  return `${round(pt, 2)}pt`;
}

function pageGeometryKey(section: SectionLayout) {
  const m = section.margins;
  return [section.pageWidthPt, section.pageHeightPt, m.topPt, m.rightPt, m.bottomPt, m.leftPt + m.gutterPt].map((value) => Math.round(value)).join("x");
}

function printCss(ctx: RenderContext, sections: SectionLayout[], usedSections: Set<number>): string {
  const pageNames = new Map<string, string>();
  const rules: string[] = [];
  const sectionRules: string[] = [];
  for (const section of sections) {
    if (!usedSections.has(section.index)) continue;
    const key = pageGeometryKey(section);
    let name = pageNames.get(key);
    if (!name) {
      name = `docxp${pageNames.size + 1}`;
      pageNames.set(key, name);
      const m = section.margins;
      rules.push(`@page ${name}{size:${toPt(section.pageWidthPt)} ${toPt(section.pageHeightPt)};margin:${toPt(m.topPt)} ${toPt(m.rightPt)} ${toPt(m.bottomPt)} ${toPt(m.leftPt + m.gutterPt)}}`);
    }
    const declarations = [`page:${name}`];
    const widths = section.columns.widthsPt;
    // CSS columns are always equal: very unequal Word columns (a narrow
    // caption column beside the text) read better as one column.
    const unequal = widths && widths.length > 1 && maxOf(widths) > minOf(widths) * 1.25;
    if (section.columns.count > 1 && !unequal) {
      declarations.push(`column-count:${section.columns.count}`, `column-gap:${toPt(section.columns.spacePt)}`);
      if (section.columns.separator) declarations.push("column-rule:0.5pt solid #000");
    }
    sectionRules.push(`.docx-s${section.index}{${declarations.join(";")}}`);
    if (ctx.fullPageSections.has(section.index)) {
      // A cover anchored to the page corner fills the whole sheet, as in Word:
      // its paragraph gets a page of its own with no margins.
      const cover = `docxcover${section.index}`;
      rules.push(`@page ${cover}{size:${toPt(section.pageWidthPt)} ${toPt(section.pageHeightPt)};margin:0}`);
      sectionRules.push(`.docx-s${section.index} :has(> .docx-fullpage){page:${cover};margin:0!important;padding:0!important;line-height:0;font-size:0;text-indent:0}.docx-s${section.index} .docx-fullpage{display:block;width:${toPt(section.pageWidthPt)}!important;height:${toPt(section.pageHeightPt - 1)}!important;max-width:none!important;max-height:none!important;object-fit:fill;margin:0!important}`);
    }
    // A picture never splits across pages: cap it at the text area height.
    const maxHeight = toPt(Math.max(36, section.textHeightPt - 2));
    sectionRules.push(`.docx-s${section.index} img{max-height:${maxHeight};object-fit:contain}.docx-s${section.index} svg.docx-svg{max-height:${maxHeight}}`);
  }
  const first = sections.find((section) => usedSections.has(section.index)) ?? sections[0]!;
  const m = first.margins;
  return `@media print{
@page{size:${toPt(first.pageWidthPt)} ${toPt(first.pageHeightPt)};margin:${toPt(m.topPt)} ${toPt(m.rightPt)} ${toPt(m.bottomPt)} ${toPt(m.leftPt + m.gutterPt)}}
${rules.join("\n")}
html,body{background:#fff}
body{font-size:${round(ctx.baseSizePt, 2)}pt;line-height:normal;margin:0;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
p,li{orphans:2;widows:2}
${sectionRules.join("\n")}
.docx-footnotes{break-inside:auto}
}`;
}

// ----- headings -----------------------------------------------------------------

/**
 * Documents typed without heading styles still have visual headings: short,
 * bold or larger lines, often "Capítulo 3". When there are no real headings,
 * promote such lines (only a consistent, repeated pattern) so the book gets
 * chapters and a table of contents.
 */
function promotePseudoHeadings(specs: BlockSpec[], ctx: RenderContext) {
  const paragraphs = specs.filter((spec): spec is ParagraphSpec => spec.kind === "paragraph");
  if (paragraphs.some((spec) => spec.headingLevel)) return 0;
  const chapterPattern = /^(cap[ií]tulo|chapter|chapitre|kapitel|cap[ií]tolo|parte|part|partie|teil|livro|book|libro|livre|buch|se[cç][aã]o|section|ato|act|acto)\s+([0-9]+|[ivxlcdm]+|[a-zà-ú]+)\b/i;
  const candidates: Array<{ spec: ParagraphSpec; signature: string }> = [];
  paragraphs.forEach((spec, index) => {
    if (spec.inTable || spec.listItem || spec.emptyParagraph || spec.tocLevel !== undefined) return;
    const text = spec.text.replace(/\s+/g, " ").trim();
    if (text.length === 0 || text.length > 110) return;
    const next = paragraphs[index + 1];
    if (!next || next.emptyParagraph && !paragraphs[index + 2]) return;
    const sizeRatio = spec.sizePt / ctx.baseSizePt;
    const regex = chapterPattern.test(text);
    const visual = (spec.allBold && (sizeRatio >= 1.1 || spec.centered || spec.caps || text.length < 60)) || sizeRatio >= 1.3;
    const terminal = /[.;:,!?]$/.test(text) && !regex;
    if ((regex || visual) && !terminal) {
      candidates.push({ spec, signature: regex ? "regex" : `${round(sizeRatio, 1)}|${spec.allBold}|${spec.centered}|${spec.caps}` });
    }
  });
  const counts = new Map<string, number>();
  for (const candidate of candidates) counts.set(candidate.signature, (counts.get(candidate.signature) ?? 0) + 1);
  const regexCount = counts.get("regex") ?? 0;
  let chosen: string | undefined;
  if (regexCount >= 2) chosen = "regex";
  else {
    // The largest repeated visual pattern (by size) wins.
    const repeated = [...counts].filter(([signature, count]) => signature !== "regex" && count >= 2);
    repeated.sort((a, b) => Number(b[0].split("|")[0]) - Number(a[0].split("|")[0]) || b[1] - a[1]);
    chosen = repeated[0]?.[0];
  }
  if (!chosen) return 0;
  let promoted = 0;
  const chosenCandidates = candidates.filter((candidate) => candidate.signature === chosen);
  // Too many "headings" means the pattern is just bold body text.
  if (chosenCandidates.length > Math.max(6, paragraphs.length * 0.25)) return 0;
  for (const { spec } of chosenCandidates) {
    spec.headingLevel = 1;
    spec.tag = "h2";
    promoted += 1;
  }
  return promoted;
}

// ----- chapters -----------------------------------------------------------------

interface ChapterDraft {
  title?: string;
  blocks: FinalBlock[];
}

function chapterText(blocks: FinalBlock[]) {
  return blocks.reduce((sum, block) => sum + block.text.length, 0);
}

function splitIntoChapters(blocks: FinalBlock[], maxChars: number, fallbackTitle: string): { chapters: ChapterDraft[]; splitLevel?: number } {
  const levels = blocks.map((block) => block.headingLevel).filter((level): level is number => Boolean(level));
  const counts = new Map<number, number>();
  for (const level of levels) counts.set(level, (counts.get(level) ?? 0) + 1);
  const sorted = [...counts.keys()].sort((a, b) => a - b);
  const splitLevel = sorted.find((level) => (counts.get(level) ?? 0) >= 2) ?? sorted[0];
  const chapters: ChapterDraft[] = [];
  let current: ChapterDraft = { blocks: [] };
  for (const block of blocks) {
    if (splitLevel !== undefined && block.headingLevel !== undefined && block.headingLevel <= splitLevel && !block.isTitle) {
      if (current.blocks.length) chapters.push(current);
      current = { title: block.headingText, blocks: [] };
    }
    current.blocks.push(block);
  }
  if (current.blocks.length) chapters.push(current);

  // Front matter before the first heading: keep it as its own chapter only
  // when it has real content, otherwise merge it into the next.
  if (chapters.length > 1 && !chapters[0]!.title) {
    const front = chapters[0]!;
    const hasContent = chapterText(front.blocks) > 0 || front.blocks.some((block) => block.hasImage);
    if (!hasContent) {
      chapters.shift();
      chapters[0]!.blocks.unshift(...front.blocks);
    } else {
      front.title = front.blocks.find((block) => block.isTitle)?.headingText ?? fallbackTitle;
    }
  }

  // Huge chapters slow every reader down: split them at paragraph boundaries,
  // preferring page breaks.
  const result: ChapterDraft[] = [];
  for (const chapter of chapters) {
    const total = chapterText(chapter.blocks);
    if (total <= maxChars) {
      result.push(chapter);
      continue;
    }
    const target = Math.ceil(total / Math.ceil(total / (maxChars * 0.6)));
    let part: ChapterDraft = { title: chapter.title, blocks: [] };
    let size = 0;
    let partIndex = 1;
    chapter.blocks.forEach((block, index) => {
      const nextIsBreak = chapter.blocks[index + 1]?.pageBreakBefore;
      part.blocks.push(block);
      size += block.text.length;
      const atGoodPoint = nextIsBreak || size >= target * 1.25;
      if (size >= target && atGoodPoint && index < chapter.blocks.length - 1) {
        result.push(part);
        partIndex += 1;
        const baseTitle = chapter.title ?? fallbackTitle;
        part = { title: `${baseTitle} (${partIndex})`, blocks: [] };
        size = 0;
      }
    });
    if (part.blocks.length) result.push(part);
  }
  return { chapters: result, splitLevel };
}

function wrapSections(blocks: FinalBlock[], sections: SectionLayout[]): string {
  let html = "";
  let index = 0;
  while (index < blocks.length) {
    const sectionIndex = blocks[index]!.sectionIndex;
    let end = index;
    while (end < blocks.length && blocks[end]!.sectionIndex === sectionIndex) end += 1;
    const run = blocks.slice(index, end);
    html += `<div class="docx-section docx-s${sectionIndex}">${sectionBody(run, sections[sectionIndex])}</div>`;
    index = end;
  }
  return html;
}

/**
 * Unequal Word columns (a narrow caption column beside the text) cannot be
 * CSS columns; when the text is split into them by column breaks, each part
 * becomes a column of Word's own width, side by side.
 */
function sectionBody(blocks: FinalBlock[], section: SectionLayout | undefined): string {
  const widths = section?.columns.widthsPt;
  const isColumnBreak = (block: FinalBlock) => block.html.startsWith('<div class="docx-column-break"></div>');
  const unequal = widths && widths.length > 1 && maxOf(widths) > minOf(widths) * 1.25;
  if (!section || !widths || !unequal || !blocks.some(isColumnBreak)) return blocks.map((block) => block.html).join("");
  const parts: string[][] = [[]];
  for (const block of blocks) {
    if (isColumnBreak(block) && parts.length < widths.length) {
      parts.push([block.html.slice('<div class="docx-column-break"></div>'.length)]);
    } else {
      parts[parts.length - 1]!.push(block.html);
    }
  }
  const total = widths.reduce((sum, width) => sum + width, 0);
  const gap = widths.length > 1 ? Math.max(0, (section.textWidthPt - total) / (widths.length - 1)) : 0;
  return `<div class="docx-cols" style="column-gap:${toPt(gap)}">${parts
    .map((part, column) => `<div class="docx-col" style="flex:0 1 ${toPt(widths[column] ?? widths[widths.length - 1]!)}">${part.join("")}</div>`)
    .join("")}</div>`;
}

function trimEmpty(blocks: FinalBlock[]): FinalBlock[] {
  let start = 0;
  let end = blocks.length;
  // Blank apart from break markers: nothing a reader would see.
  const empty = (block: FinalBlock) => !block.text.trim() && !block.hasImage && !/<(math|table|svg|hr|img)\b/.test(block.html.replace(/<div class="docx-(?:page|column)-break[^"]*"><\/div>/g, ""));
  while (start < end && empty(blocks[start]!)) start += 1;
  while (end > start && empty(blocks[end - 1]!)) end -= 1;
  return blocks.slice(start, end);
}

function noteSection(ctx: RenderContext, keys: string[], heading?: string): string {
  const unique = [...new Set(keys)].filter((key) => ctx.notes.has(key));
  if (unique.length === 0) return "";
  const items = unique.map((key) => {
    const note = ctx.notes.get(key)!;
    // Notes without Word's own number run get the backlink at the start of their first paragraph.
    const backlink = `<a class="docx-noteback" href="#${key}-ref">${escapeHtml(note.label)}</a> `;
    const body = /docx-noteback/.test(note.html)
      ? note.html
      : /^<p\b[^>]*>/.test(note.html) ? note.html.replace(/^<p\b[^>]*>/, (open) => open + backlink) : `<p>${backlink}</p>${note.html}`;
    return `<aside class="docx-footnote" epub:type="${note.kind === "footnote" ? "footnote" : "endnote"}" role="doc-${note.kind === "footnote" ? "footnote" : "endnote"}" id="${key}">${body}</aside>`;
  }).join("");
  return `<section class="docx-footnotes" epub:type="${heading ? "endnotes" : "footnotes"}" role="doc-${heading ? "endnotes" : "footnotes"}">${heading ? `<h1 class="docx-notes-title">${escapeHtml(heading)}</h1>` : "<hr />"}${items}</section>`;
}

// ----- header/footer templates -----------------------------------------------------

async function renderHeaderFooter(ctx: RenderContext, relationshipId: string | undefined, section: SectionLayout, kind: "header" | "footer"): Promise<string | undefined> {
  if (!relationshipId) return undefined;
  const mainRels = await ctx.opc.relationships(ctx.mainPart);
  const relationship = mainRels.get(relationshipId);
  if (!relationship || relationship.external) return undefined;
  const document = await ctx.opc.xml(relationship.target);
  const root = document?.documentElement;
  if (!root) return undefined;
  const scope: RenderScope = {
    ctx,
    part: relationship.target,
    rels: await ctx.opc.relationships(relationship.target),
    section,
    mode: "header",
    widthPt: section.textWidthPt,
  };
  const savedFields = ctx.fieldStack;
  ctx.fieldStack = [];
  const specs = await renderNodes(children(root), scope, {});
  ctx.fieldStack = savedFields;
  const blocks = finalizeBlocks(specs, ctx);
  const visible = blocks.some((block) => block.text.trim() || block.hasImage || /pageNumber|totalPages/.test(block.html));
  if (!visible) return "";
  void kind;
  return blocks.map((block) => block.html).join("");
}

function templateFor(html: string | undefined, kind: "header" | "footer", section: SectionLayout, css: string, baseFont: string | undefined, baseSizePt: number): string | undefined {
  if (html === undefined) return undefined;
  const m = section.margins;
  const vertical = kind === "header"
    ? `padding-top:${toPt(m.headerPt)};`
    : `position:absolute;bottom:${toPt(m.footerPt)};`;
  const classes = new Set<string>();
  for (const match of html.matchAll(/class="([^"]+)"/g)) for (const name of match[1]!.split(/\s+/)) classes.add(name);
  const usedRules = css.split("\n").filter((rule) => {
    const selector = /^\.(x\d+)\{/.exec(rule)?.[1];
    return !selector || classes.has(selector);
  }).filter((rule) => !rule.startsWith("@media") && !rule.startsWith("@font-face")).join("\n");
  const font = baseFont ? `font-family:${baseFont.replace(/"/g, "'")};` : "";
  // Chromium renders header/footer templates in the page margin, outside the
  // document; everything must be inline and sized explicitly.
  return `<style>${BASE_CSS}${usedRules}.docx-hf p{margin:0}.docx-hf img{max-width:100%}</style><div class="docx-hf" style="box-sizing:border-box;width:100%;${vertical}padding-left:${toPt(m.leftPt + m.gutterPt)};padding-right:${toPt(m.rightPt)};${font}font-size:${round(baseSizePt, 2)}pt;line-height:1.15;color:#000;-webkit-print-color-adjust:exact;">${html}</div>`;
}

// ----- entry --------------------------------------------------------------------

export async function convertDocx(bytes: Uint8Array | ArrayBuffer, options: ConvertDocxOptions): Promise<DocxConversion> {
  const progress = options.onProgress ?? (() => undefined);
  const opc = await OpcPackage.open(bytes, options.parseXml);
  const mainPart = await opc.mainDocumentPath();
  const documentXml = await opc.xml(mainPart);
  const body = descendants(documentXml, "body")[0];
  if (!body) throw new DocxCorruptError("DOCX sem corpo de documento (w:body).");
  progress(0.05, "Lendo estilos do Word");

  const themePart = await opc.partOfKind(mainPart, "theme");
  const theme = themePart ? readTheme(await opc.xml(themePart)) : emptyTheme();
  const stylesPart = await opc.partOfKind(mainPart, "styles");
  const sheet = parseStyleSheet(stylesPart ? await opc.xml(stylesPart) : null, theme);
  const numberingPart = await opc.partOfKind(mainPart, "numbering");
  const numbering = Numbering.parse(numberingPart ? await opc.xml(numberingPart) : null, theme);
  const settingsPart = await opc.partOfKind(mainPart, "settings");
  const settings = parseSettings(settingsPart ? await opc.xml(settingsPart) : null);
  const fontTablePart = await opc.partOfKind(mainPart, "fontTable");
  const fontTable = parseFontTable(fontTablePart ? await opc.xml(fontTablePart) : null);
  const metadata = await readDocxMetadataFromPackage(opc);

  const readNotes = async (kind: "footnotes" | "endnotes", localName: string) => {
    const notes = new Map<string, Element>();
    const part = await opc.partOfKind(mainPart, kind);
    if (!part) return notes;
    for (const note of children((await opc.xml(part))?.documentElement, localName)) {
      const resolvedId = attr(note, "id");
      const resolvedType = attr(note, "type");
      if (resolvedId && (!resolvedType || resolvedType === "normal")) notes.set(resolvedId, note);
    }
    return notes;
  };

  const baseRun: RunProps = mergeRun(sheet.docDefaultsRun, chainRunProps(sheet, sheet.defaultParagraphStyle));
  const baseSizePt = baseRun.sizePt ?? sheet.docDefaultsRun.sizePt ?? 10;
  const sections = collectSections(body);
  const documentLanguage = metadata.language ?? baseRun.lang ?? settings.themeLanguage;

  const ctx: RenderContext = {
    opc,
    mainPart,
    theme,
    sheet,
    numbering,
    fonts: fontTable.fonts,
    settings,
    css: new CssRegistry(),
    baseSizePt,
    baseFont: baseRun.fontAscii,
    baseRun,
    resources: [],
    imageByPart: new Map(),
    footnotes: await readNotes("footnotes", "footnote"),
    endnotes: await readNotes("endnotes", "endnote"),
    notes: new Map(),
    footnoteCount: 0,
    endnoteCount: 0,
    fieldStack: [],
    usedIds: new Set(),
    bookmarkIds: new Map(),
    warnings: new Set(),
    stats: emptyStats(),
    sections,
    documentLanguage,
    idCounter: 0,
    fullPageSections: new Set(),
  };

  numbering.language = documentLanguage;
  const fontFaces = await embedFonts(ctx, fontTablePart, fontTable.embedded);
  progress(0.12, "Convertendo o documento");

  let sectionIndex = 0;
  const mainRels = await opc.relationships(mainPart);
  const scope: RenderScope = {
    ctx,
    part: mainPart,
    rels: mainRels,
    section: sections[0]!,
    mode: "body",
    widthPt: sections[0]!.textWidthPt,
  };
  const bodyNodes = children(body).filter((node) => node.localName !== "sectPr");
  const specs: BlockSpec[] = [];
  const chunk = Math.max(1, Math.floor(bodyNodes.length / 20));
  for (let index = 0; index < bodyNodes.length; index += 1) {
    const node = bodyNodes[index]!;
    const nodeSpecs = await renderNodes([node], scope, {
      sectionIndex: () => sectionIndex,
      onSectionEnd: () => {
        sectionIndex = Math.min(sections.length - 1, sectionIndex + 1);
        scope.section = sections[sectionIndex]!;
        scope.widthPt = scope.section.textWidthPt / Math.max(1, scope.section.columns.count);
      },
    });
    pushAll(specs, nodeSpecs);
    if (index % chunk === 0) progress(0.12 + (index / bodyNodes.length) * 0.68, "Convertendo o documento");
  }

  const promoted = promotePseudoHeadings(specs, ctx);
  progress(0.82, "Montando capitulos");
  const blocks = finalizeBlocks(specs, ctx);

  // Section breaks that start a new page.
  for (let index = 1; index < blocks.length; index += 1) {
    const previous = blocks[index - 1]!;
    const block = blocks[index]!;
    if (block.sectionIndex !== previous.sectionIndex) {
      const section = sections[block.sectionIndex];
      if (section && section.breakType !== "continuous" && section.breakType !== "nextColumn") {
        block.pageBreakBefore = true;
        if (section.breakType === "oddPage") block.pageSide = "odd";
        else if (section.breakType === "evenPage") block.pageSide = "even";
      }
    }
  }

  // Empty paragraphs right before a page break only push a blank line to the
  // bottom of the page (or onto a page of its own): Word shows nothing there.
  const isEmptyBlock = (block: FinalBlock) => !block.text.trim() && !block.hasImage && !block.noteKeys.length
    && !/<(math|table|svg|hr|img)\b|docx-page-break|\sid="/.test(block.html);
  for (let index = blocks.length - 1; index > 0; index -= 1) {
    const block = blocks[index]!;
    if (!(block.pageBreakBefore || block.html.startsWith('<div class="docx-page-break'))) continue;
    let cursor = index - 1;
    // An empty paragraph that itself starts a page is a blank page in Word: keep it.
    while (cursor >= 0 && isEmptyBlock(blocks[cursor]!) && !blocks[cursor]!.pageBreakBefore) cursor -= 1;
    if (cursor < index - 1) {
      blocks.splice(cursor + 1, index - 1 - cursor);
      index = cursor + 1;
    }
  }

  // Hard breaks as zero-height markers, once over the whole sequence.
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    if (!block.pageBreakBefore || block.html.startsWith('<div class="docx-page-break')) continue;
    if (index > 0 && /^<div class="docx-page-break/.test(blocks[index - 1]!.html) && !blocks[index - 1]!.text.trim() && !/<\/div>./.test(blocks[index - 1]!.html)) continue;
    block.html = `<div class="docx-page-break${block.pageSide ? ` docx-break-${block.pageSide}` : ""}"></div>${block.html}`;
  }

  const fallbackTitle = metadata.title
    ?? blocks.find((block) => block.isTitle)?.headingText
    ?? blocks.find((block) => block.headingLevel)?.headingText;
  const { chapters: drafts, splitLevel } = splitIntoChapters(blocks, options.maxChapterChars ?? 120_000, fallbackTitle ?? "Documento");

  const chapters: DocxChapter[] = [];
  const toc: DocxTocEntry[] = [];
  const usedSections = new Set<number>();
  let carriedBefore: FinalBlock[] = [];
  for (const draft of drafts) {
    const trimmed = trimEmpty(draft.blocks);
    if (trimmed.length === 0) {
      pushAll(carriedBefore, draft.blocks);
      continue;
    }
    const start = draft.blocks.indexOf(trimmed[0]!);
    const end = draft.blocks.indexOf(trimmed[trimmed.length - 1]!) + 1;
    const before = [...carriedBefore, ...draft.blocks.slice(0, start)];
    const after = draft.blocks.slice(end);
    carriedBefore = [];
    const chapterIndex = chapters.length;
    for (const block of trimmed) {
      usedSections.add(block.sectionIndex);
      if ((block.headingLevel || block.isTitle) && block.headingText && block.anchorId) {
        const level = block.isTitle ? 1 : block.headingLevel!;
        const relative = splitLevel ? level - splitLevel + 1 : level;
        if (relative <= 3) toc.push({ title: block.headingText, chapterIndex, anchor: block.anchorId, level: Math.max(1, relative) });
      }
    }
    const notes = noteSection(ctx, trimmed.flatMap((block) => block.noteKeys).filter((key) => key.startsWith("footnote-")));
    chapters.push({
      title: draft.title,
      html: wrapSections(trimmed, sections) + notes,
      printBefore: before.length ? wrapSections(before, sections) : undefined,
      printAfter: after.length ? wrapSections(after, sections) : undefined,
    });
  }
  if (chapters.length === 0) chapters.push({ title: fallbackTitle, html: "<p></p>" });
  // The chapter list in the TOC is enough when headings are only chapter titles.
  const endnoteKeys = [...ctx.notes.keys()].filter((key) => key.startsWith("endnote-"));
  if (endnoteKeys.length) {
    const heading = notesTitle(documentLanguage);
    chapters.push({ title: heading, html: noteSection(ctx, endnoteKeys, heading) });
  }

  // Header/footer templates for the paginated (PDF) output.
  progress(0.9, "Preparando layout de pagina");
  const mainSection = [...sections].sort((a, b) => countBlocks(blocks, b.index) - countBlocks(blocks, a.index))[0] ?? sections[0]!;
  const headerDefault = await renderHeaderFooter(ctx, mainSection.headers.default, mainSection, "header");
  const footerDefault = await renderHeaderFooter(ctx, mainSection.footers.default, mainSection, "footer");
  const firstSection = sections[0]!;
  const titlePage = firstSection.titlePage;
  const headerFirst = titlePage ? await renderHeaderFooter(ctx, firstSection.headers.first, firstSection, "header") ?? "" : undefined;
  const footerFirst = titlePage ? await renderHeaderFooter(ctx, firstSection.footers.first, firstSection, "footer") ?? "" : undefined;
  const headerEven = settings.evenAndOddHeaders ? await renderHeaderFooter(ctx, mainSection.headers.even, mainSection, "header") : undefined;
  const footerEven = settings.evenAndOddHeaders ? await renderHeaderFooter(ctx, mainSection.footers.even, mainSection, "footer") : undefined;

  const baseFontStack = fontStack(ctx.baseFont, ctx.fonts);
  const css = [
    ...fontFaces,
    baseFontStack ? `body{font-family:${baseFontStack}}` : "",
    BASE_CSS.trim(),
    ctx.css.rules(),
    printCss(ctx, sections, usedSections.size ? usedSections : new Set([0])),
  ].filter(Boolean).join("\n");
  const generatedCss = ctx.css.rules();
  const template = (html: string | undefined, kind: "header" | "footer", section: SectionLayout) => templateFor(html, kind, section, generatedCss, baseFontStack, baseSizePt);

  ctx.resources.push({ href: STYLESHEET_HREF, mediaType: "text/css", data: new TextEncoder().encode(css) });

  const pageSetup: DocxPageSetup = {
    mainSection,
    sections,
    templates: {
      default: { header: template(headerDefault, "header", mainSection), footer: template(footerDefault, "footer", mainSection) },
      first: titlePage ? { header: template(headerFirst, "header", firstSection), footer: template(footerFirst, "footer", firstSection) } : undefined,
      even: settings.evenAndOddHeaders ? { header: template(headerEven, "header", mainSection), footer: template(footerEven, "footer", mainSection) } : undefined,
    },
    titlePage,
    evenAndOddHeaders: settings.evenAndOddHeaders,
  };

  progress(1, "Documento convertido");
  return {
    metadata: {
      ...metadata,
      title: metadata.title ?? fallbackTitle,
      language: documentLanguage,
    },
    chapters,
    toc,
    resources: ctx.resources,
    stylesheetHref: STYLESHEET_HREF,
    pageSetup,
    warnings: [...ctx.warnings],
    stats: {
      ...ctx.stats,
      sections: sections.length,
      pseudoHeadings: promoted,
      pageWidthMm: round(ptToMm(firstSection.pageWidthPt), 1),
      pageHeightMm: round(ptToMm(firstSection.pageHeightPt), 1),
      cssClasses: generatedCss.split("\n").length,
    },
  };
}

function countBlocks(blocks: FinalBlock[], sectionIndex: number) {
  let count = 0;
  for (const block of blocks) if (block.sectionIndex === sectionIndex) count += block.text.length + (block.hasImage ? 200 : 0);
  return count;
}

