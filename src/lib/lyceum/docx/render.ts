import { attr, child, children, escapeHtml, stripInvalidXmlChars, val } from "./xml";
import {
  chainParaProps,
  chainRunProps,
  combineToggles,
  headingLevelForStyle,
  isTitleStyle,
  mergePara,
  mergeRun,
  parseParaProps,
  parseRunProps,
  tocLevelForStyle,
  type ParaProps,
  type RunProps,
} from "./styles";
import {
  borderCss,
  boxBordersCss,
  emOf,
  marginDeclarations,
  paragraphBoxCss,
  paragraphRunCss,
  runCss,
  type RunCss,
} from "./css";
import { bookmarkId, uniqueId, type FieldState, type RenderContext, type RenderScope } from "./context";
import { isSymbolFont, mapSymbolChar, mapSymbolText } from "./symbols";
import { ommlLinearText, ommlToMathml, mathParaJustification } from "./omml";
import { formatNumber } from "./numbering";
import { renderDrawing } from "./drawing";
import { renderTable } from "./table";
import { round } from "./units";

// ----- block specs -------------------------------------------------------------

export interface ParagraphSpec {
  kind: "paragraph";
  tag: string;
  classes: string[];
  box: string[];
  runDeclarations: string[];
  sizePt: number;
  inner: string;
  attrs: Record<string, string>;
  beforePt: number;
  afterPt: number;
  contextual: boolean;
  styleId?: string;
  groupKey?: string;
  groupDeclarations?: string[];
  betweenBorder?: string;
  headingLevel?: number;
  isTitle: boolean;
  tocLevel?: number;
  text: string;
  listItem: boolean;
  inTable: boolean;
  allBold: boolean;
  centered: boolean;
  caps: boolean;
  emptyParagraph: boolean;
  pageBreakBefore: boolean;
  sectionIndex: number;
  noteKeys: string[];
  hasImage: boolean;
}

export interface RawSpec {
  kind: "raw";
  /** Builds the HTML, adding a class that carries the computed top margin. */
  build(extraClass: string): string;
  marginSizePt: number;
  text: string;
  sectionIndex: number;
  noteKeys: string[];
  pageBreak?: boolean;
  hasImage: boolean;
}

export interface DropCapSpec {
  kind: "dropcap";
  html: string;
  sectionIndex: number;
}

export type BlockSpec = ParagraphSpec | RawSpec | DropCapSpec;

export interface FinalBlock {
  html: string;
  text: string;
  headingLevel?: number;
  headingText?: string;
  anchorId?: string;
  isTitle: boolean;
  sectionIndex: number;
  noteKeys: string[];
  pageBreakBefore: boolean;
  /** Section breaks that start on an odd (recto) or even (verso) page. */
  pageSide?: "odd" | "even";
  hasImage: boolean;
}

// ----- caches ------------------------------------------------------------------

const runChainCache = new WeakMap<RenderContext, Map<string, RunProps>>();
const paraChainCache = new WeakMap<RenderContext, Map<string, ParaProps>>();

function cachedRunChain(ctx: RenderContext, styleId: string | undefined): RunProps {
  if (!styleId) return {};
  let cache = runChainCache.get(ctx);
  if (!cache) runChainCache.set(ctx, (cache = new Map()));
  let props = cache.get(styleId);
  if (!props) cache.set(styleId, (props = chainRunProps(ctx.sheet, styleId)));
  return props;
}

function cachedParaChain(ctx: RenderContext, styleId: string | undefined): ParaProps {
  if (!styleId) return {};
  let cache = paraChainCache.get(ctx);
  if (!cache) paraChainCache.set(ctx, (cache = new Map()));
  let props = cache.get(styleId);
  if (!props) cache.set(styleId, (props = chainParaProps(ctx.sheet, styleId)));
  return props;
}

// ----- inline ------------------------------------------------------------------

type PieceKind = "text" | "raw" | "tab" | "pagebreak" | "columnbreak";

interface InlinePiece {
  kind: PieceKind;
  html: string;
  css?: RunCss;
  lang?: string;
  dir?: string;
  href?: string;
  linkable: boolean;
  bold?: boolean;
  visible?: boolean;
}

interface ParagraphState {
  scope: RenderScope;
  paraRun: RunProps;
  pieces: InlinePiece[];
  floats: BlockSpec[];
  linkStack: string[];
  dirStack: string[];
  hidden: boolean;
  textRunCount: number;
  boldRunCount: number;
  noteBacklink?: { label: string; refId: string; noteId: string };
  /** Characters per run font: the dominant one sets Word's single line height. */
  runFonts: Map<string, number>;
}

/** Escapes text and keeps Word's visible runs of spaces. */
export function textToHtml(text: string): string {
  return escapeHtml(stripInvalidXmlChars(text));
}

/**
 * Word keeps every space; HTML collapses them. Over the serialized line (tags
 * skipped), a space that follows another space or starts the line becomes a
 * no-break space, so single spaces stay break opportunities.
 */
export function preserveSpaces(html: string): string {
  let result = "";
  let previousSpace = true;
  let index = 0;
  while (index < html.length) {
    const character = html[index]!;
    if (character === "<") {
      const end = html.indexOf(">", index);
      if (end < 0) {
        result += html.slice(index);
        break;
      }
      const tag = html.slice(index, end + 1);
      result += tag;
      // A line break restarts the line.
      if (/^<br\b/i.test(tag)) previousSpace = true;
      index = end + 1;
      continue;
    }
    if (character === " ") {
      result += previousSpace ? "\u00a0" : " ";
      previousSpace = true;
    } else {
      result += character;
      previousSpace = character === "\u00a0";
    }
    index += 1;
  }
  return result;
}

function canEmit(ctx: RenderContext) {
  return !ctx.fieldStack.some((field) => field.phase === "code" || field.suppress);
}

function currentHref(state: ParagraphState): string | undefined {
  const fieldLink = [...state.scope.ctx.fieldStack].reverse().find((field) => field.phase === "result" && field.href)?.href;
  return state.linkStack[state.linkStack.length - 1] ?? fieldLink;
}

function pushPiece(state: ParagraphState, piece: Omit<InlinePiece, "href" | "dir"> & { href?: string }) {
  const href = piece.linkable ? piece.href ?? currentHref(state) : undefined;
  state.pieces.push({ ...piece, href, dir: state.dirStack[state.dirStack.length - 1] });
}

function quoted(instruction: string, after: RegExp): string | undefined {
  const match = after.exec(instruction);
  return match?.[1];
}

function analyzeField(field: FieldState, scope: RenderScope) {
  const instruction = field.instruction.trim();
  const type = (/^(\S+)/.exec(instruction)?.[1] ?? "").toUpperCase();
  field.type = type;
  const ctx = scope.ctx;
  ctx.stats.fields += 1;
  if (type === "HYPERLINK") {
    const anchor = quoted(instruction, /\\l\s+"([^"]*)"/);
    const target = quoted(instruction, /^HYPERLINK\s+"([^"]*)"/i) ?? /^HYPERLINK\s+([^\s\\"]+)/i.exec(instruction)?.[1];
    if (target) field.href = anchor ? `${target}#${anchor}` : target;
    else if (anchor) field.href = `#${bookmarkId(ctx, anchor)}`;
  } else if (type === "REF" || type === "NOTEREF" || type === "PAGEREF") {
    const name = /^\S+\s+"?([^\s"\\]+)/.exec(instruction)?.[1];
    if (name && /\\h/.test(instruction)) field.href = `#${bookmarkId(ctx, name)}`;
    // Word's page numbers do not match the converted layout.
    if (type === "PAGEREF") field.suppress = true;
  } else if (type === "PAGE" || type === "NUMPAGES" || type === "SECTIONPAGES") {
    if (scope.mode === "header") field.suppress = true;
  } else if (type === "XE" || type === "TC" || type === "RD" || type === "TA") {
    field.suppress = true;
  }
}

function emitFieldPlaceholder(field: FieldState, state: ParagraphState, css?: RunCss) {
  if (field.emitted) return;
  const scope = state.scope;
  if (scope.mode === "header" && (field.type === "PAGE" || field.type === "NUMPAGES" || field.type === "SECTIONPAGES")) {
    field.emitted = true;
    const placeholder = field.type === "PAGE" ? '<span class="pageNumber"></span>' : '<span class="totalPages"></span>';
    pushPiece(state, { kind: "text", html: placeholder, css, linkable: false });
  } else if (field.type === "SYMBOL") {
    field.emitted = true;
    const code = Number(/^SYMBOL\s+(\d+)/i.exec(field.instruction.trim())?.[1]);
    const font = quoted(field.instruction, /\\f\s+"([^"]+)"/);
    if (Number.isFinite(code)) {
      const character = mapSymbolChar(font, code) ?? String.fromCodePoint(code);
      pushPiece(state, { kind: "text", html: escapeHtml(character), css, linkable: true });
    }
  }
}


function runPropsFor(run: Element, state: ParagraphState): RunProps {
  const ctx = state.scope.ctx;
  const rPr = child(run, "rPr");
  const styleId = val(rPr, "rStyle") ?? ctx.sheet.defaultCharacterStyle;
  const characterLevel = cachedRunChain(ctx, styleId);
  const combined = combineToggles(state.paraRun, characterLevel);
  return mergeRun(combined, parseRunProps(rPr, ctx.theme));
}

function langFor(props: RunProps, ctx: RenderContext): string | undefined {
  const lang = props.rtl || props.complexScript ? props.langBidi ?? props.lang : props.lang;
  if (!lang || !ctx.documentLanguage) return undefined;
  return lang.toLowerCase() === ctx.documentLanguage.toLowerCase() ? undefined : lang;
}

async function renderNoteReference(kind: "footnote" | "endnote", id: string | undefined, custom: boolean, state: ParagraphState, css: RunCss) {
  const ctx = state.scope.ctx;
  if (!id) return;
  const source = kind === "footnote" ? ctx.footnotes : ctx.endnotes;
  const note = source.get(id);
  if (!note) return;
  const key = `${kind}-${id}`;
  let body = ctx.notes.get(key);
  if (!body) {
    const count = kind === "footnote" ? ++ctx.footnoteCount : ++ctx.endnoteCount;
    const format = kind === "footnote" ? ctx.settings.footnoteFormat : ctx.settings.endnoteFormat;
    const start = kind === "footnote" ? ctx.settings.footnoteStart : ctx.settings.endnoteStart;
    const label = format === "chicago"
      ? ["*", "†", "‡", "§"][(count - 1) % 4]!.repeat(Math.floor((count - 1) / 4) + 1)
      : formatNumber(count + start - 1, format);
    body = { key, kind, id, label, html: "" };
    ctx.notes.set(key, body);
    if (kind === "footnote") ctx.stats.footnotes += 1;
    else ctx.stats.endnotes += 1;
    const notePart = await ctx.opc.partOfKind(ctx.mainPart, kind === "footnote" ? "footnotes" : "endnotes");
    const noteScope: RenderScope = {
      ...state.scope,
      part: notePart ?? state.scope.part,
      rels: notePart ? await ctx.opc.relationships(notePart) : state.scope.rels,
      mode: "note",
      cell: undefined,
      noteSink: undefined,
    };
    const savedFields = ctx.fieldStack;
    ctx.fieldStack = [];
    const specs = await renderNodes(children(note), noteScope, { noteBacklink: { label, refId: `${key}-ref`, noteId: key } });
    ctx.fieldStack = savedFields;
    body.html = finalizeBlocks(specs, ctx).map((block) => block.html).join("");
  }
  state.scope.noteSink?.push(key);
  const html = `<a class="docx-noteref" epub:type="noteref" role="doc-noteref" id="${key}-ref" href="#${key}">${custom ? "" : escapeHtml(body.label)}</a>`;
  pushPiece(state, { kind: "text", html, css, linkable: false, visible: true });
}

async function renderRunContent(nodes: Element[], run: Element, state: ParagraphState, props: RunProps, css: RunCss) {
  const scope = state.scope;
  const ctx = scope.ctx;
  const lang = langFor(props, ctx);
  const symbolFont = isSymbolFont(props.fontAscii) ? props.fontAscii : undefined;
  const hidden = Boolean(props.hidden);
  for (const item of nodes) {
    switch (item.localName) {
      case "fldChar": {
        const type = attr(item, "fldCharType");
        if (type === "begin") {
          ctx.fieldStack.push({ instruction: "", phase: "code", type: "", suppress: false, emitted: false });
        } else if (type === "separate") {
          const field = ctx.fieldStack[ctx.fieldStack.length - 1];
          if (field && field.phase === "code") {
            analyzeField(field, scope);
            field.phase = "result";
            if (canEmitAbove(ctx)) emitFieldPlaceholder(field, state, css);
          }
        } else if (type === "end") {
          const field = ctx.fieldStack.pop();
          if (field && field.phase === "code") {
            analyzeField(field, scope);
            field.phase = "result";
            if (canEmit(ctx)) emitFieldPlaceholder(field, state, css);
          }
        }
        break;
      }
      case "instrText": {
        const field = ctx.fieldStack[ctx.fieldStack.length - 1];
        if (field && field.phase === "code") field.instruction += item.textContent ?? "";
        break;
      }
      case "t": {
        if (hidden || !canEmit(ctx)) break;
        let text = item.textContent ?? "";
        if (!text) break;
        if (symbolFont) text = mapSymbolText(symbolFont, text);
        else if (/[\uF020-\uF0FF]/.test(text)) text = text.replace(/[\uF020-\uF0FF]/g, (character) => mapSymbolChar("Symbol", character.charCodeAt(0)) ?? "•");
        state.textRunCount += 1;
        if (props.bold) state.boldRunCount += 1;
        pushPiece(state, { kind: "text", html: textToHtml(text), css, lang, linkable: true, bold: Boolean(props.bold), visible: /\S/.test(text) });
        break;
      }
      case "delText":
        break;
      case "tab":
      case "ptab":
        if (!hidden && canEmit(ctx)) pushPiece(state, { kind: "tab", html: "\t", css, linkable: true });
        break;
      case "br":
      case "cr": {
        if (hidden || !canEmit(ctx)) break;
        const type = attr(item, "type");
        if (type === "page") pushPiece(state, { kind: "pagebreak", html: "", linkable: false });
        else if (type === "column") pushPiece(state, { kind: "columnbreak", html: "", linkable: false });
        else {
          const clear = attr(item, "clear");
          pushPiece(state, { kind: "raw", html: clear && clear !== "none" ? `<br class="docx-clear-${clear === "all" ? "both" : clear}" />` : "<br />", linkable: false });
        }
        break;
      }
      case "noBreakHyphen":
        if (!hidden && canEmit(ctx)) pushPiece(state, { kind: "text", html: "\u2011", css, lang, linkable: true, visible: true });
        break;
      case "softHyphen":
        if (!hidden && canEmit(ctx)) pushPiece(state, { kind: "text", html: "\u00ad", css, lang, linkable: true });
        break;
      case "sym": {
        if (hidden || !canEmit(ctx)) break;
        const code = Number.parseInt(attr(item, "char") ?? "", 16);
        if (!Number.isFinite(code)) break;
        const character = mapSymbolChar(attr(item, "font"), code) ?? (code >= 0xf000 && code <= 0xf0ff ? "•" : String.fromCodePoint(code));
        pushPiece(state, { kind: "text", html: escapeHtml(character), css, lang, linkable: true, visible: true });
        break;
      }
      case "drawing":
      case "pict":
      case "object": {
        if (hidden || !canEmit(ctx)) break;
        const rendered = await renderDrawing(item, scope);
        if (rendered.inline) pushPiece(state, { kind: "raw", html: rendered.inline, linkable: true, visible: true });
        state.floats.push(...rendered.blocks);
        break;
      }
      case "footnoteReference":
      case "endnoteReference":
        if (!canEmit(ctx)) break;
        await renderNoteReference(item.localName === "footnoteReference" ? "footnote" : "endnote", attr(item, "id"), attr(item, "customMarkFollows") === "1" || attr(item, "customMarkFollows") === "true", state, css);
        break;
      case "footnoteRef":
      case "endnoteRef":
        if (state.noteBacklink) {
          const { label, refId } = state.noteBacklink;
          pushPiece(state, { kind: "text", html: `<a class="docx-noteback" href="#${refId}">${escapeHtml(label)}</a>`, css, linkable: false, visible: true });
        }
        break;
      case "pgNum":
        if (scope.mode === "header") pushPiece(state, { kind: "text", html: '<span class="pageNumber"></span>', css, linkable: false });
        break;
      case "ruby": {
        if (hidden || !canEmit(ctx)) break;
        const base = await inlineHtml(children(child(item, "rubyBase")), state);
        const annotation = await inlineHtml(children(child(item, "rt")), state);
        pushPiece(state, { kind: "raw", html: `<ruby>${base}<rt>${annotation}</rt></ruby>`, linkable: true, visible: true });
        break;
      }
      case "AlternateContent":
        await renderRunContent(alternateContentChildren(item), run, state, props, css);
        break;
      default:
        break;
    }
  }
}

function canEmitAbove(ctx: RenderContext) {
  return !ctx.fieldStack.slice(0, -1).some((field) => field.phase === "code" || field.suppress);
}

const SUPPORTED_CHOICES = new Set(["wps", "wpg", "wpc", "wp14", "w14", "w15", "w16se", "w16cid", "w16", "a14", "v", "o", "m", "mc", "wpi", "wne", "cx", "cx1", "cx2", "c14", "aink", "am3d", "w10"]);

/** Picks the mc:Choice we understand, else the mc:Fallback. */
export function alternateContentChildren(element: Element): Element[] {
  for (const choice of children(element, "Choice")) {
    const requires = (attr(choice, "Requires") ?? "").split(/\s+/).filter(Boolean);
    // Inks and 3D models render poorly; their fallback picture is better.
    if (requires.some((prefix) => prefix === "aink" || prefix === "am3d")) continue;
    if (requires.every((prefix) => SUPPORTED_CHOICES.has(prefix))) return children(choice);
  }
  return children(child(element, "Fallback"));
}

async function renderRun(run: Element, state: ParagraphState) {
  const props = runPropsFor(run, state);
  const css = runCss(props, state.paraRun, state.scope.ctx.fonts, state.scope.ctx.baseSizePt);
  if (props.fontAscii && !props.hidden) {
    let length = 0;
    for (const node of children(run)) if (node.localName === "t") length += node.textContent?.length ?? 0;
    if (length) state.runFonts.set(props.fontAscii, (state.runFonts.get(props.fontAscii) ?? 0) + length);
  }
  if (props.rtl) state.dirStack.push("rtl");
  await renderRunContent(children(run), run, state, props, css);
  if (props.rtl) state.dirStack.pop();
}

async function inlineHtml(nodes: Element[], state: ParagraphState): Promise<string> {
  const nested: ParagraphState = { ...state, pieces: [], floats: [], linkStack: [...state.linkStack], dirStack: [...state.dirStack] };
  await renderInlineNodes(nodes, nested);
  state.floats.push(...nested.floats);
  return serializePieces(nested.pieces, state.scope.ctx.css);
}

export async function renderInlineNodes(nodes: Element[], state: ParagraphState): Promise<void> {
  const scope = state.scope;
  const ctx = scope.ctx;
  for (const node of nodes) {
    switch (node.localName) {
      case "r":
        await renderRun(node, state);
        break;
      case "hyperlink": {
        const relationship = state.scope.rels.get(attr(node, "id") ?? "");
        const anchor = attr(node, "anchor");
        let href: string | undefined;
        if (relationship?.external) href = relationship.target + (anchor ? `#${anchor}` : "");
        else if (anchor) href = `#${bookmarkId(ctx, anchor)}`;
        if (href) state.linkStack.push(href);
        await renderInlineNodes(children(node), state);
        if (href) state.linkStack.pop();
        break;
      }
      case "fldSimple": {
        const field: FieldState = { instruction: attr(node, "instr") ?? "", phase: "code", type: "", suppress: false, emitted: false };
        ctx.fieldStack.push(field);
        analyzeField(field, scope);
        field.phase = "result";
        const hasResult = children(node).some((item) => item.localName === "r");
        if (!hasResult || field.suppress) emitFieldPlaceholder(field, state);
        await renderInlineNodes(children(node), state);
        ctx.fieldStack.pop();
        break;
      }
      case "ins":
      case "moveTo":
      case "smartTag":
      case "customXml":
        await renderInlineNodes(children(node), state);
        break;
      case "dir":
      case "bdo": {
        const direction = val(node, "val") ?? attr(node, "val");
        state.dirStack.push(direction === "rtl" ? "rtl" : "ltr");
        await renderInlineNodes(children(node), state);
        state.dirStack.pop();
        break;
      }
      case "sdt":
        await renderInlineNodes(children(child(node, "sdtContent")), state);
        break;
      case "bookmarkStart": {
        const name = attr(node, "name");
        if (name && name !== "_GoBack") {
          pushPiece(state, { kind: "raw", html: `<span id="${bookmarkId(ctx, name)}"></span>`, linkable: false });
        }
        break;
      }
      case "oMath":
        if (canEmit(ctx)) {
          ctx.stats.equations += 1;
          pushPiece(state, { kind: "raw", html: ommlToMathml(node, "inline"), linkable: false, visible: true });
        }
        break;
      case "oMathPara":
        if (canEmit(ctx)) {
          const justify = mathParaJustification(node);
          for (const math of children(node, "oMath")) {
            ctx.stats.equations += 1;
            const align = justify === "left" ? ' class="docx-math-left"' : justify === "right" ? ' class="docx-math-right"' : "";
            const html = ommlToMathml(math, "block");
            pushPiece(state, { kind: "raw", html: align ? html.replace("<math ", `<math${align} `) : html, linkable: false, visible: true });
          }
        }
        break;
      case "AlternateContent":
        await renderInlineNodes(alternateContentChildren(node), state);
        break;
      default:
        break;
    }
  }
}

function pieceSignature(piece: InlinePiece) {
  return `${piece.css ? `${piece.css.declarations.join(";")}|${piece.css.tags.join(",")}` : ""}|${piece.lang ?? ""}|${piece.dir ?? ""}`;
}

function wrapStyled(html: string, css: RunCss | undefined, lang: string | undefined, dir: string | undefined, registry: RenderContext["css"]): string {
  let result = html;
  if (css) {
    for (const tag of [...css.tags].reverse()) result = `<${tag}>${result}</${tag}>`;
    const className = registry.classFor(css.declarations);
    const attributes = [className ? `class="${className}"` : "", lang ? `lang="${escapeHtml(lang)}"` : "", dir ? `dir="${dir}"` : ""].filter(Boolean).join(" ");
    if (attributes) result = `<span ${attributes}>${result}</span>`;
  } else if (lang || dir) {
    result = `<span${lang ? ` lang="${escapeHtml(lang)}"` : ""}${dir ? ` dir="${dir}"` : ""}>${result}</span>`;
  }
  return result;
}

/** Serializes pieces, merging runs with identical formatting and links. */
export function serializePieces(pieces: InlinePiece[], registry: RenderContext["css"]): string {
  let html = "";
  let index = 0;
  while (index < pieces.length) {
    const href = pieces[index]!.href;
    let end = index;
    while (end < pieces.length && pieces[end]!.href === href) end += 1;
    let group = "";
    let cursor = index;
    while (cursor < end) {
      const piece = pieces[cursor]!;
      if (piece.kind === "raw" || piece.kind === "pagebreak" || piece.kind === "columnbreak") {
        group += piece.html;
        cursor += 1;
        continue;
      }
      const signature = pieceSignature(piece);
      let text = "";
      while (cursor < end && (pieces[cursor]!.kind === "text" || pieces[cursor]!.kind === "tab") && pieceSignature(pieces[cursor]!) === signature) {
        text += pieces[cursor]!.html;
        cursor += 1;
      }
      group += wrapStyled(text, piece.css, piece.lang, piece.dir, registry);
    }
    html += href ? `<a href="${escapeHtml(href)}">${group}</a>` : group;
    index = end;
  }
  return preserveSpaces(html);
}

// ----- paragraphs --------------------------------------------------------------

function plainText(html: string) {
  return html
    .replace(/<math\b[\s\S]*?<\/math>/g, (math) => ` ${/alttext="([^"]*)"/.exec(math)?.[1] ?? ""} `)
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
}

interface RightTab {
  leader?: string;
}

function rightTabFor(para: ParaProps, scope: RenderScope): RightTab | null {
  const tabs = para.tabs ?? [];
  const stop = [...tabs].reverse().find((tab) => tab.kind === "right" || tab.kind === "end" || tab.kind === "decimal");
  if (!stop) return null;
  // Only stops near the right edge behave like a "push to the margin" tab.
  if (stop.positionPt < scope.widthPt * 0.55) return null;
  return { leader: stop.leader };
}

function markerHtml(text: string, run: RunCss, hangingPt: number, sizePt: number, justification: string, suffix: string, registry: RenderContext["css"]): string {
  const declarations = [...run.declarations];
  if (suffix === "tab" && hangingPt > 0) declarations.push(`min-width:${emOf(hangingPt, sizePt)}`);
  if (justification === "right") declarations.push("text-align:right");
  else if (justification === "center") declarations.push("text-align:center");
  const className = ["docx-marker", suffix === "tab" ? "docx-marker-tab" : "", registry.classFor(declarations)].filter(Boolean).join(" ");
  let inner = escapeHtml(text);
  for (const tag of [...run.tags].reverse()) inner = `<${tag}>${inner}</${tag}>`;
  return `<span class="${className}" aria-hidden="false">${inner}</span>${suffix === "space" ? " " : ""}`;
}

export interface NodeHooks {
  onSectionEnd?: () => void;
  noteBacklink?: { label: string; refId: string; noteId: string };
  sectionIndex?: () => number;
}

async function renderParagraph(p: Element, scope: RenderScope, hooks: NodeHooks): Promise<BlockSpec[]> {
  const ctx = scope.ctx;
  const pPr = child(p, "pPr");
  const direct = parseParaProps(pPr, ctx.theme);
  const styleId = val(pPr, "pStyle") ?? ctx.sheet.defaultParagraphStyle;
  const styleParagraph = cachedParaChain(ctx, styleId);
  const styleRun = cachedRunChain(ctx, styleId);
  const numId = direct.numId ?? styleParagraph.numId;
  const ilvl = direct.ilvl ?? styleParagraph.ilvl ?? 0;
  const level = numId && numId !== "0" ? ctx.numbering.level(numId, ilvl, ctx.sheet) : undefined;

  const isNormal = styleId === ctx.sheet.defaultParagraphStyle;
  let para: ParaProps = { ...ctx.sheet.docDefaultsPara };
  let paraRun: RunProps = { ...ctx.sheet.docDefaultsRun };
  if (scope.cell && isNormal) {
    // Word quirk: inside a table the table style beats the Normal style.
    para = mergePara(mergePara(para, styleParagraph), scope.cell.pPr);
    paraRun = mergeRun(mergeRun(paraRun, styleRun), scope.cell.rPr);
  } else if (scope.cell) {
    para = mergePara(mergePara(para, scope.cell.pPr), styleParagraph);
    paraRun = mergeRun(mergeRun(paraRun, scope.cell.rPr), styleRun);
  } else {
    para = mergePara(para, styleParagraph);
    paraRun = mergeRun(paraRun, styleRun);
  }
  if (level) para = mergePara(para, level.pPr);
  para = mergePara(para, direct);
  // A paragraph keeps numbering only when numId resolves; numId 0 removes it.
  if (direct.numId === "0") para.numId = undefined;

  const state: ParagraphState = {
    scope,
    paraRun,
    pieces: [],
    floats: [],
    linkStack: [],
    dirStack: [],
    hidden: false,
    textRunCount: 0,
    boldRunCount: 0,
    noteBacklink: hooks.noteBacklink,
    runFonts: new Map(),
  };
  // The note's own number goes only into the first paragraph of the note.
  if (hooks.noteBacklink) hooks.noteBacklink = undefined;
  const noteKeys: string[] = [];
  const innerScope: RenderScope = { ...scope, noteSink: noteKeys };
  state.scope = innerScope;
  await renderInlineNodes(children(p), state);
  ctx.stats.paragraphs += 1;

  // A paragraph whose mark and text are all hidden disappears entirely.
  const markHidden = parseRunProps(child(pPr, "rPr"), ctx.theme).hidden;
  if (markHidden && !state.pieces.some((piece) => piece.visible || piece.kind === "raw")) return state.floats;

  const sectionIndex = hooks.sectionIndex ? hooks.sectionIndex() : scope.section.index;
  const outline = para.outlineLevel !== undefined && para.outlineLevel < 9 ? para.outlineLevel + 1 : undefined;
  const isTitle = isTitleStyle(ctx.sheet, styleId);
  const headingLevel = outline ?? headingLevelForStyle(ctx.sheet, styleId);
  const tocLevel = tocLevelForStyle(ctx.sheet, styleId);
  const isHeading = Boolean(headingLevel) || isTitle;

  // Trailing tabs and spaces (e.g. a TOC line whose page number was dropped).
  while (state.pieces.length && (state.pieces[state.pieces.length - 1]!.kind === "tab" || (state.pieces[state.pieces.length - 1]!.kind === "text" && !state.pieces[state.pieces.length - 1]!.visible && !/<span class="(pageNumber|totalPages)"/.test(state.pieces[state.pieces.length - 1]!.html)))) {
    state.pieces.pop();
  }
  if (tocLevel !== undefined) {
    // Static TOCs keep "Title<tab>12"; drop the page number with its tab.
    const lastTab = state.pieces.map((piece) => piece.kind).lastIndexOf("tab");
    if (lastTab >= 0 && state.pieces.slice(lastTab + 1).every((piece) => piece.kind !== "text" || /^[\divxlcdm\s\u00a0]*$/i.test(plainText(piece.html)))) {
      state.pieces.splice(lastTab);
    }
  }

  // List marker.
  let marker = "";
  let markerText = "";
  if (numId && numId !== "0" && para.numId !== undefined) {
    const next = ctx.numbering.next(numId, ilvl, ctx.sheet);
    if (next && (next.text || next.level.pictureBullet)) {
      const markerRun = mergeRun(paraRun, next.level.rPr);
      // Marker fonts are for the glyph only; it was already mapped to Unicode.
      if (isSymbolFont(markerRun.fontAscii)) markerRun.fontAscii = paraRun.fontAscii;
      const markerCss = runCss({ ...markerRun, underline: undefined }, paraRun, ctx.fonts, ctx.baseSizePt);
      markerText = next.text;
      marker = markerHtml(next.text, markerCss, para.hangingPt ?? 0, paraRun.sizePt ?? ctx.baseSizePt, next.level.justification, next.level.suffix, ctx.css);
    }
  }

  const dominantFont = [...state.runFonts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0];
  // A line with no text (blank paragraph, or only pictures) is as tall as the
  // paragraph mark's font, which often differs from the style's (spacer lines).
  const hasText = state.pieces.some((piece) => piece.kind === "text" && piece.visible) || Boolean(marker);
  const lineRun = hasText ? paraRun : mergeRun(paraRun, parseRunProps(child(pPr, "rPr"), ctx.theme));
  const box = paragraphBoxCss(para, dominantFont ? { ...lineRun, fontAscii: dominantFont } : lineRun, ctx.baseSizePt, marker ? { hangingPt: para.hangingPt ?? 0 } : undefined);
  // A line holding only pictures is as tall as the pictures plus the mark
  // font's descent in Word; a CSS strut would add its half-leading on top.
  if (!hasText && para.lineRule !== "exact" && state.pieces.some((piece) => piece.kind === "raw" && /<(img|svg)\b/.test(piece.html))
    && !state.pieces.some((piece) => piece.kind === "raw" && /<br\b/.test(piece.html))) {
    const index = box.declarations.findIndex((declaration) => declaration.startsWith("line-height:"));
    if (index >= 0) box.declarations.splice(index, 1);
    box.declarations.push("line-height:0");
  }
  const runDeclarations = paragraphRunCss(lineRun, ctx.fonts, ctx.baseSizePt, ctx.baseFont, isHeading);
  const classes: string[] = [];
  if (marker) classes.push("docx-li");
  if (tocLevel !== undefined) classes.push("docx-toc");

  const attrs: Record<string, string> = {};
  const paragraphLang = paraRun.lang && ctx.documentLanguage && paraRun.lang.toLowerCase() !== ctx.documentLanguage.toLowerCase() ? paraRun.lang : undefined;
  if (paragraphLang) attrs.lang = paragraphLang;
  if (para.bidi) attrs.dir = "rtl";

  const groupDeclarations = boxBordersCss(para.borders, para.shading, box.sizePt);
  const groupKey = groupDeclarations.length ? groupDeclarations.join(";") : undefined;
  const between = para.borders?.between ? borderCss(para.borders.between) : undefined;

  const beforePt = para.beforeAuto ? 14 : para.spacingBeforePt ?? 0;
  const afterPt = para.afterAuto ? 14 : para.spacingAfterPt ?? 0;

  // Split at manual page/column breaks.
  const segments: Array<{ pieces: InlinePiece[]; breakBefore: "page" | "column" | null }> = [{ pieces: [], breakBefore: null }];
  for (const piece of state.pieces) {
    if (piece.kind === "pagebreak" || piece.kind === "columnbreak") {
      segments.push({ pieces: [], breakBefore: piece.kind === "pagebreak" ? "page" : "column" });
    } else {
      segments[segments.length - 1]!.pieces.push(piece);
    }
  }

  const tag = isTitle ? "h1" : headingLevel ? `h${Math.min(6, headingLevel)}` : "p";
  const specs: BlockSpec[] = [];
  const rightTab = rightTabFor(para, scope);

  // Drop caps become a floated span merged into the next paragraph.
  if (para.frame?.dropCap) {
    const lines = Math.max(2, para.frame.lines ?? 3);
    const lineHeight = para.lineRule === "exact" && para.lineValue ? para.lineValue / 20 : (paraRun.sizePt ?? ctx.baseSizePt) * 1.2;
    const sizePt = paraRun.sizePt ?? ctx.baseSizePt;
    const className = ctx.css.classFor([...runDeclarations, `font-size:${round((lines * lineHeight) / sizePt, 3)}em`, "float:left", "line-height:0.85", "margin:0.05em 0.08em 0 0"]);
    return [{ kind: "dropcap", html: `<span class="docx-dropcap ${className}">${serializePieces(state.pieces, ctx.css)}</span>`, sectionIndex }, ...state.floats];
  }

  segments.forEach((segment, segmentIndex) => {
    // A paragraph that opens with a page break has nothing before it.
    if (segmentIndex === 0 && segments.length > 1 && !marker && segment.pieces.every((piece) => piece.kind !== "text" && piece.kind !== "raw" && piece.kind !== "tab" || (piece.kind === "text" && !plainText(piece.html).trim()))) return;
    if (segmentIndex > 0 && segment.pieces.length === 0) {
      specs.push({
        kind: "raw",
        build: () => `<div class="docx-${segment.breakBefore === "column" ? "column" : "page"}-break"></div>`,
        marginSizePt: box.sizePt,
        text: "",
        sectionIndex,
        noteKeys: [],
        pageBreak: segment.breakBefore === "page",
        hasImage: false,
      });
      return;
    }
    if (segmentIndex > 0) {
      specs.push({
        kind: "raw",
        build: () => `<div class="docx-${segment.breakBefore === "column" ? "column" : "page"}-break"></div>`,
        marginSizePt: box.sizePt,
        text: "",
        sectionIndex,
        noteKeys: [],
        pageBreak: segment.breakBefore === "page",
        hasImage: false,
      });
    }
    let pieces = segment.pieces;
    let inner: string;
    const segmentClasses = [...classes];
    const segmentBox = [...box.declarations];
    const tabIndexes = pieces.map((piece, index) => (piece.kind === "tab" ? index : -1)).filter((index) => index >= 0);
    if (rightTab && tabIndexes.length > 0) {
      const last = tabIndexes[tabIndexes.length - 1]!;
      const left = pieces.slice(0, last);
      const right = pieces.slice(last + 1);
      const leader = rightTab.leader && rightTab.leader !== "none" ? ` docx-leader-${rightTab.leader}` : "";
      const leftHtml = serializePieces(left, ctx.css);
      inner = `<span class="docx-tl">${(segmentIndex === 0 ? marker : "") + leftHtml.replace(/\t/g, " ")}</span><span class="docx-leader${leader}"></span><span class="docx-tr">${serializePieces(right, ctx.css)}</span>`;
      segmentClasses.push("docx-rtab");
      pieces = [];
    } else {
      if (tabIndexes.length > 0) {
        segmentClasses.push("docx-tabs");
        const firstLeftStop = (para.tabs ?? []).find((tab) => (tab.kind === "left" || tab.kind === "start") && tab.positionPt > (para.indentLeftPt ?? 0));
        const tabSize = firstLeftStop ? firstLeftStop.positionPt - (para.indentLeftPt ?? 0) : ctx.settings.defaultTabStopPt;
        segmentBox.push(`tab-size:${emOf(Math.max(6, tabSize), box.sizePt)}`);
      }
      inner = (segmentIndex === 0 ? marker : "") + serializePieces(pieces, ctx.css);
    }
    const text = plainText(inner);
    const hasImage = /<(img|svg)\b/.test(inner);
    const empty = !text.trim() && !hasImage && !/<math\b/.test(inner);
    specs.push({
      kind: "paragraph",
      tag,
      classes: segmentClasses,
      box: segmentBox,
      runDeclarations,
      sizePt: box.sizePt,
      inner: empty ? inner + "\u00a0" : inner,
      attrs: { ...attrs },
      beforePt: segmentIndex === 0 ? beforePt : 0,
      afterPt: segmentIndex === segments.length - 1 ? afterPt : 0,
      contextual: Boolean(para.contextualSpacing),
      styleId,
      groupKey,
      groupDeclarations: groupKey ? groupDeclarations : undefined,
      betweenBorder: between && between !== "none" ? between : undefined,
      headingLevel: empty ? undefined : headingLevel,
      isTitle: isTitle && !empty,
      tocLevel,
      text: markerText && !text.startsWith(markerText) ? `${markerText} ${text}` : text,
      listItem: Boolean(marker),
      inTable: Boolean(scope.cell),
      allBold: state.textRunCount > 0 && state.boldRunCount === state.textRunCount || Boolean(paraRun.bold),
      centered: para.align === "center",
      caps: Boolean(paraRun.caps),
      emptyParagraph: empty,
      pageBreakBefore: Boolean(para.pageBreakBefore) && segmentIndex === 0,
      sectionIndex,
      noteKeys: segmentIndex === 0 ? noteKeys : [],
      hasImage,
    });
  });
  specs.push(...state.floats);
  return specs;
}

// ----- containers ----------------------------------------------------------------

export async function renderNodes(nodes: Element[], scope: RenderScope, hooks: NodeHooks = {}): Promise<BlockSpec[]> {
  const ctx = scope.ctx;
  const specs: BlockSpec[] = [];
  const pendingAnchors: string[] = [];
  const attachAnchors = (from: number) => {
    if (!pendingAnchors.length) return;
    const target = specs.slice(from).find((spec): spec is ParagraphSpec => spec.kind === "paragraph");
    if (target) {
      target.inner = pendingAnchors.map((id) => `<span id="${id}"></span>`).join("") + target.inner;
      pendingAnchors.length = 0;
    }
  };
  for (const node of nodes) {
    const start = specs.length;
    switch (node.localName) {
      case "p": {
        specs.push(...await renderParagraph(node, scope, hooks));
        attachAnchors(start);
        if (child(child(node, "pPr"), "sectPr")) hooks.onSectionEnd?.();
        break;
      }
      case "tbl":
        specs.push(await renderTable(node, scope, hooks));
        break;
      case "sdt":
        specs.push(...await renderNodes(children(child(node, "sdtContent")), scope, hooks));
        attachAnchors(start);
        break;
      case "customXml":
      case "ins":
      case "moveTo":
        specs.push(...await renderNodes(children(node), scope, hooks));
        break;
      case "bookmarkStart": {
        const name = attr(node, "name");
        if (name && name !== "_GoBack") pendingAnchors.push(bookmarkId(ctx, name));
        break;
      }
      case "altChunk":
        specs.push(...await renderAltChunk(node, scope));
        break;
      case "oMathPara": {
        const html = children(node, "oMath").map((math) => ommlToMathml(math, "block")).join("");
        ctx.stats.equations += children(node, "oMath").length;
        specs.push({ kind: "raw", build: (extra) => `<div class="docx-math ${extra}">${html}</div>`, marginSizePt: ctx.baseSizePt, text: ommlLinearText(node), sectionIndex: scope.section.index, noteKeys: [], hasImage: false });
        break;
      }
      case "AlternateContent":
        specs.push(...await renderNodes(alternateContentChildren(node), scope, hooks));
        break;
      default:
        break;
    }
  }
  if (pendingAnchors.length) {
    specs.push({ kind: "raw", build: () => pendingAnchors.map((id) => `<span id="${id}"></span>`).join(""), marginSizePt: ctx.baseSizePt, text: "", sectionIndex: scope.section.index, noteKeys: [], hasImage: false });
  }
  return specs;
}

async function renderAltChunk(node: Element, scope: RenderScope): Promise<BlockSpec[]> {
  const relationship = scope.rels.get(attr(node, "id") ?? "");
  if (!relationship || relationship.external) return [];
  const source = await scope.ctx.opc.text(relationship.target);
  if (!source) return [];
  if (/^\s*</.test(source) && /<html|<body|<p\b/i.test(source)) {
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(source)?.[1] ?? source;
    const cleaned = body.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
    return [{ kind: "raw", build: (extra) => `<div class="docx-altchunk ${extra}">${cleaned}</div>`, marginSizePt: scope.ctx.baseSizePt, text: plainText(cleaned), sectionIndex: scope.section.index, noteKeys: [], hasImage: /<img\b/i.test(cleaned) }];
  }
  scope.ctx.warnings.add("Um trecho incorporado (altChunk) em formato nao HTML foi ignorado.");
  return [];
}

// ----- finalization --------------------------------------------------------------

function slug(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Turns specs into HTML. Word adds the previous paragraph's "space after" to
 * the next one's "space before" (no collapsing), skips both between same-style
 * paragraphs with contextual spacing, and joins consecutive paragraphs with
 * identical borders into one box.
 */
export function finalizeBlocks(specs: BlockSpec[], ctx: RenderContext, options: { keepTrailingSpace?: boolean } = {}): FinalBlock[] {
  const blocks: FinalBlock[] = [];
  let previous: { afterPt: number; styleId?: string; contextual: boolean } | null = null;
  let group: { key: string; declarations: string[]; items: string[]; between?: string } | null = null;
  let pendingDropCap = "";
  // A page-break block makes the next block start a page (kept when chapters split there).
  let pendingPageBreak = false;
  const pushBlock = (block: FinalBlock) => {
    if (pendingPageBreak && !block.html.startsWith('<div class="docx-page-break')) {
      block.pageBreakBefore = true;
      pendingPageBreak = false;
    }
    blocks.push(block);
  };
  let lastIndex = -1;
  for (let index = specs.length - 1; index >= 0; index -= 1) {
    if (specs[index]!.kind !== "dropcap") {
      lastIndex = index;
      break;
    }
  }

  const flushGroup = () => {
    if (!group) return;
    const className = ctx.css.classFor(group.declarations);
    const last = blocks[blocks.length - 1];
    if (last) last.html = `<div class="docx-box ${className}">${group.items.join("")}</div>`;
    group = null;
  };

  specs.forEach((spec, index) => {
    if (spec.kind === "dropcap") {
      pendingDropCap += spec.html;
      return;
    }
    if (spec.kind === "raw") {
      flushGroup();
      const topPt = previous ? previous.afterPt : 0;
      const marginClass = topPt > 0.01 ? ctx.css.classFor(marginDeclarations(topPt, 0, spec.marginSizePt)) : "";
      pushBlock({
        html: spec.build(marginClass),
        text: spec.text,
        isTitle: false,
        sectionIndex: spec.sectionIndex,
        noteKeys: spec.noteKeys,
        pageBreakBefore: false,
        hasImage: spec.hasImage,
      });
      if (spec.pageBreak) pendingPageBreak = true;
      previous = null;
      return;
    }
    const sameStyle = previous && previous.styleId === spec.styleId;
    const before = sameStyle && spec.contextual ? 0 : spec.beforePt;
    const prevAfter = previous ? (sameStyle && previous.contextual ? 0 : previous.afterPt) : 0;
    const isLast = index === lastIndex;
    const bottom = isLast && options.keepTrailingSpace ? spec.afterPt : 0;
    const box = [...spec.box];
    const inGroup = Boolean(spec.groupKey) && group?.key === spec.groupKey;
    if (inGroup && group?.between) box.push(`border-top:${group.between}`, `padding-top:${emOf(1, spec.sizePt)}`);
    const declarations = [...spec.runDeclarations, ...box, ...marginDeclarations(before + prevAfter, bottom, spec.sizePt)];
    const classes = [...spec.classes];
    const generated = ctx.css.classFor(declarations);
    if (generated) classes.push(generated);
    const attrs = { ...spec.attrs };
    let anchorId: string | undefined;
    let headingText: string | undefined;
    if (spec.headingLevel || spec.isTitle) {
      headingText = spec.text.replace(/\s+/g, " ").trim();
      anchorId = uniqueId(ctx, `h-${slug(headingText) || "section"}`);
      attrs.id = anchorId;
    }
    const attributeText = [
      classes.length ? `class="${classes.join(" ")}"` : "",
      ...Object.entries(attrs).map(([name, value]) => `${name}="${escapeHtml(value)}"`),
    ].filter(Boolean).join(" ");
    const inner = pendingDropCap ? pendingDropCap + spec.inner.replace(/^\u00a0$/, "") : spec.inner;
    pendingDropCap = "";
    const html = `<${spec.tag}${attributeText ? ` ${attributeText}` : ""}>${inner}</${spec.tag}>`;

    if (spec.groupKey) {
      if (group && group.key === spec.groupKey) {
        group.items.push(html);
        const last = blocks[blocks.length - 1]!;
        last.text += `\n${spec.text}`;
        last.noteKeys.push(...spec.noteKeys);
      } else {
        flushGroup();
        group = { key: spec.groupKey, declarations: spec.groupDeclarations ?? [], items: [html], between: spec.betweenBorder };
        pushBlock({ html, text: spec.text, headingLevel: spec.headingLevel, headingText, anchorId, isTitle: spec.isTitle, sectionIndex: spec.sectionIndex, noteKeys: [...spec.noteKeys], pageBreakBefore: spec.pageBreakBefore, hasImage: spec.hasImage });
      }
    } else {
      flushGroup();
      pushBlock({ html, text: spec.text, headingLevel: spec.headingLevel, headingText, anchorId, isTitle: spec.isTitle, sectionIndex: spec.sectionIndex, noteKeys: [...spec.noteKeys], pageBreakBefore: spec.pageBreakBefore, hasImage: spec.hasImage });
    }
    previous = { afterPt: spec.afterPt, styleId: spec.styleId, contextual: spec.contextual };
  });
  flushGroup();
  if (pendingDropCap) blocks.push({ html: `<p>${pendingDropCap}</p>`, text: "", isTitle: false, sectionIndex: 0, noteKeys: [], pageBreakBefore: false, hasImage: false });
  return blocks;
}
