/**
 * Plain text to chapters (no Node or DOM APIs: also used in the browser).
 *
 * The text is analysed before it is rendered:
 * - paragraph layout: blank-line separated blocks, one paragraph per line,
 *   indented "print" paragraphs, or hard-wrapped lines with no other marker;
 *   hard-wrapped lines are joined back into paragraphs;
 * - markup: Markdown and Textile are detected and rendered;
 * - headings: only short lines that stand on their own count as chapter
 *   headings, and text before the first heading is kept.
 */
import type { LyceumTextualChapter } from "../schema/types";
import { escapeXml } from "../textual";
import { minOf, maxOf } from "../arrays";

export type TxtParagraphType = "auto" | "block" | "single" | "print" | "unformatted" | "off";
export type TxtFormatting = "auto" | "plain" | "markdown" | "textile";

export interface TxtStructureOptions {
  paragraphType?: TxtParagraphType;
  formatting?: TxtFormatting;
  /** Split chapters on heading lines (default true). */
  detectHeadings?: boolean;
}

export interface TxtAnalysis {
  paragraphType: Exclude<TxtParagraphType, "auto">;
  formatting: Exclude<TxtFormatting, "auto">;
}

const CHAPTER_WORD = /^(?:chapter|chapitre|cap[ií]tulo|capitolo|kapitel|parte|part|partie|teil|book|livro|livre|libro|buch|tome|prologue|pr[oó]logo|epilogue|ep[ií]logo|prolog|epilog)\b/i;
const CHAPTER_NUMBER = /^(?:chapter|chapitre|cap[ií]tulo|capitolo|kapitel|parte|part|partie|teil|book|livro|livre|libro|buch|tome)\s+(?:\d+|[ivxlcdm]+\b|[a-z]\b|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|first|second|third|primeiro|segundo|terceiro|premier|un|une|deux|trois|uno|dos|tres)\b)/i;
const CJK_CHAPTER = /^第[0-9０-９一二三四五六七八九十百千]+[章回話节節巻卷部篇]/;
const MAX_HEADING_LENGTH = 80;
const SENTENCE_END = /[.!?…:;»"”'’)\]]$/;

function percentile(sorted: number[], fraction: number) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]!;
}

/** Markdown/Textile signals counted per line; plain prose scores near zero. */
function detectFormatting(lines: string[]): TxtAnalysis["formatting"] {
  let markdown = 0;
  let textile = 0;
  let fence = 0;
  for (const line of lines) {
    if (/^#{1,6}\s+\S/.test(line)) markdown += 2;
    if (/^```/.test(line)) fence += 1;
    if (/^\s{0,3}(?:[-*+]|\d+\.)\s+\S/.test(line)) markdown += 0.5;
    if (/^>\s?\S/.test(line)) markdown += 0.5;
    if (/^\|.*\|\s*$/.test(line) || /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line)) markdown += 0.5;
    if (/\[[^\]]+\]\([^)\s]+\)/.test(line)) markdown += 1;
    if (/(?:^|[\s(])(\*\*|__)\S[^*_]*\S?\1(?=[\s.,;:!?)]|$)/.test(line)) markdown += 0.5;
    if (/^h[1-6](?:\([^)]*\))?\.\s+\S/.test(line)) textile += 2;
    if (/^(?:bq|p|fn\d+)\.\s+\S/.test(line)) textile += 1;
    if (/"[^"]+":(?:https?:\/\/|\/|#)\S+/.test(line)) textile += 1;
    if (/^\*{1,2}\s+\S/.test(line) && !/\*\S.*\S\*/.test(line)) textile += 0.25;
  }
  markdown += fence >= 2 ? 2 : 0;
  const nonEmpty = Math.max(1, lines.filter((line) => line.trim()).length);
  const words = lines.reduce((sum, line) => sum + (line.match(/\S+/g)?.length ?? 0), 0);
  // Relative to both the line and the word count, so a few stray asterisks
  // in a long text do not turn it into Markdown; and a structural signal
  // (heading, list, quote, fence, table) is required.
  const threshold = Math.max(2, nonEmpty * 0.02, words / 2000);
  const structural = lines.some((line) => /^(?:#{1,6}\s+\S|```|>\s?\S|\s{0,3}(?:[-*+]|\d+\.)\s+\S|\|.*\|\s*$|h[1-6]\.\s|bq\.\s)/.test(line));
  if (!structural) return "plain";
  if (textile >= threshold && textile > markdown) return "textile";
  if (markdown >= threshold) return "markdown";
  return "plain";
}

/**
 * Decides how paragraphs are laid out, from line statistics: the share of
 * blank lines, of indented lines, the spread of line lengths and how often a
 * line ends a sentence.
 */
export function analyzeText(text: string): TxtAnalysis {
  const lines = text.split("\n");
  const formatting = detectFormatting(lines);
  const nonEmpty = lines.filter((line) => line.trim());
  if (!nonEmpty.length) return { paragraphType: "single", formatting };
  const blank = lines.length - nonEmpty.length;
  const lengths = nonEmpty.map((line) => line.trimEnd().length).sort((a, b) => a - b);
  const wrapWidth = percentile(lengths, 0.9);
  const indented = nonEmpty.filter((line) => /^(?:\t| {2,}|\u3000)\S/.test(line)).length / nonEmpty.length;
  const sentenceEnds = nonEmpty.filter((line) => SENTENCE_END.test(line.trimEnd())).length / nonEmpty.length;
  // Hard wrapping: most lines close to one width and many not ending a sentence.
  const nearWidth = nonEmpty.filter((line) => line.trimEnd().length >= wrapWidth * 0.75).length / nonEmpty.length;
  const wrapped = wrapWidth >= 40 && wrapWidth <= 100 && nearWidth > 0.5 && sentenceEnds < 0.6;

  if (blank / lines.length >= 0.08 && wrapped) return { paragraphType: "block", formatting };
  if (blank / lines.length >= 0.08) {
    // Blank lines between one-line paragraphs, or blocks of short lines.
    return { paragraphType: "block", formatting };
  }
  if (wrapped && indented >= 0.03 && indented <= 0.6) return { paragraphType: "print", formatting };
  if (wrapped) return { paragraphType: "unformatted", formatting };
  return { paragraphType: "single", formatting };
}

// ---------------------------------------------------------------- paragraphs

/** Joins hard-wrapped lines; a line-end hyphen between letters is kept, without the space. */
function joinWrapped(lines: string[]) {
  let result = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!result) result = line;
    else if (/\p{L}-$/u.test(result) && /^\p{L}/u.test(line)) result += line;
    else result += ` ${line}`;
  }
  return result;
}

interface TextBlock {
  /** Lines of the block as they appear in the source. */
  lines: string[];
  /** Keep the line breaks (verse, addresses, tables of short lines). */
  preserveBreaks: boolean;
}

function isVerseBlock(lines: string[], wrapWidth: number) {
  if (lines.length < 2) return false;
  // Text made only of short lines (verse, lists) has no wrapping to undo.
  if (wrapWidth < 40) return true;
  const longest = maxOf(lines.map((line) => line.trim().length));
  return longest < wrapWidth * 0.7;
}

function paragraphBlocks(lines: string[], type: TxtAnalysis["paragraphType"]): TextBlock[] {
  const nonEmpty = lines.filter((line) => line.trim());
  const wrapWidth = percentile(nonEmpty.map((line) => line.trimEnd().length).sort((a, b) => a - b), 0.9);
  const blocks: TextBlock[] = [];
  const push = (group: string[], preserve = false) => {
    if (group.some((line) => line.trim())) blocks.push({ lines: group, preserveBreaks: preserve });
  };

  if (type === "off") {
    let group: string[] = [];
    for (const line of lines) {
      if (line.trim()) group.push(line);
      else if (group.length) { push(group, true); group = []; }
    }
    push(group, true);
    return blocks;
  }
  if (type === "single") {
    for (const line of lines) push([line]);
    return blocks;
  }
  if (type === "block") {
    let group: string[] = [];
    for (const line of lines) {
      if (line.trim()) group.push(line);
      else if (group.length) { push(group, isVerseBlock(group, wrapWidth)); group = []; }
    }
    push(group, isVerseBlock(group, wrapWidth));
    return blocks;
  }
  if (type === "print") {
    let group: string[] = [];
    for (const line of lines) {
      if (!line.trim()) { push(group); group = []; continue; }
      if (/^(?:\t| {2,}|\u3000)\S/.test(line) && group.length) { push(group); group = []; }
      group.push(line);
    }
    push(group);
    return blocks;
  }
  // unformatted: a line well short of the wrap width that ends a sentence
  // closes its paragraph.
  let group: string[] = [];
  for (const line of lines) {
    if (!line.trim()) { push(group); group = []; continue; }
    group.push(line);
    const trimmed = line.trimEnd();
    if (trimmed.length < wrapWidth * 0.8 && SENTENCE_END.test(trimmed)) { push(group); group = []; }
  }
  push(group);
  return blocks;
}

function renderPlainBlock(block: TextBlock) {
  if (block.preserveBreaks) return `<p>${block.lines.map((line) => escapeXml(line.trim())).join("<br />")}</p>`;
  return `<p>${escapeXml(joinWrapped(block.lines))}</p>`;
}

// ---------------------------------------------------------------- markup

function safeHref(href: string) {
  return /^(?:https?:|mailto:|#|\/|\.{0,2}\/|[\w-]+\.x?html?)/i.test(href) ? href : "#";
}

function markdownInline(text: string): string {
  const codes: string[] = [];
  let value = text.replace(/`([^`]+)`/g, (_match, code: string) => `\uE010${codes.push(code) - 1}\uE011`);
  value = escapeXml(value)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_m, alt: string) => alt)
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_m, label: string, href: string) => `<a href="${safeHref(href)}">${label}</a>`)
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "<strong>$2</strong>")
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
  return value.replace(/\uE010(\d+)\uE011/g, (_m, index: string) => `<code>${escapeXml(codes[Number(index)]!)}</code>`);
}

function textileInline(text: string): string {
  return escapeXml(text)
    .replace(/&quot;([^&]+)&quot;:((?:https?:\/\/|\/|#)[^\s<]+?)(?=[.,;:!?]?(?:\s|$))/g, (_m, label: string, href: string) => `<a href="${safeHref(href)}">${label}</a>`)
    .replace(/(^|[\s(])\*(?=\S)([^*]*?\S)\*(?=[\s.,;:!?)]|$)/g, "$1<strong>$2</strong>")
    .replace(/(^|[\s(])_(?=\S)([^_]*?\S)_(?=[\s.,;:!?)]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])@(?=\S)([^@]*?\S)@(?=[\s.,;:!?)]|$)/g, "$1<code>$2</code>")
    .replace(/(^|[\s(])-(?=\S)([^-]*?\S)-(?=[\s.,;:!?)]|$)/g, "$1<del>$2</del>");
}

interface RenderedLine {
  html: string;
  heading?: { level: number; text: string };
}

/** Markdown block structure: headings, lists, quotes, fences, tables, rules. */
function renderMarkdown(lines: string[]): RenderedLine[] {
  const out: RenderedLine[] = [];
  let index = 0;
  const isTableSeparator = (line: string) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
  const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => markdownInline(cell.trim()));
  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) { index += 1; continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      out.push({ html: `<h${level}>${markdownInline(heading[2]!)}</h${level}>`, heading: { level, text: heading[2]! } });
      index += 1;
      continue;
    }
    if (index + 1 < lines.length && line.trim() && /^(=+|-+)\s*$/.test(lines[index + 1]!) && !/^\s*[-*+]\s/.test(line)) {
      const level = lines[index + 1]!.startsWith("=") ? 1 : 2;
      out.push({ html: `<h${level}>${markdownInline(line.trim())}</h${level}>`, heading: { level, text: line.trim() } });
      index += 2;
      continue;
    }
    if (/^```|^~~~/.test(line)) {
      const fence = line.slice(0, 3);
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.startsWith(fence)) code.push(lines[index++]!);
      index += 1;
      out.push({ html: `<pre><code>${escapeXml(code.join("\n"))}</code></pre>` });
      continue;
    }
    if (/^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)) {
      out.push({ html: "<hr />" });
      index += 1;
      continue;
    }
    if (/^\|/.test(line) && index + 1 < lines.length && isTableSeparator(lines[index + 1]!)) {
      const head = cells(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && /^\|/.test(lines[index]!)) rows.push(cells(lines[index++]!));
      out.push({ html: `<table><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>` });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index]!)) quoted.push(lines[index++]!.replace(/^>\s?/, ""));
      out.push({ html: `<blockquote>${renderMarkdown(quoted).map((item) => item.html).join("")}</blockquote>` });
      continue;
    }
    const listItem = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    if (listItem.test(line)) {
      // Nested lists by indentation.
      const render = (baseIndent: number): string => {
        const ordered = /^\d/.test(listItem.exec(lines[index]!)![2]!);
        const items: string[] = [];
        while (index < lines.length) {
          const match = listItem.exec(lines[index]!);
          if (!match || match[1]!.length < baseIndent) break;
          if (match[1]!.length > baseIndent) {
            const nested = render(match[1]!.length);
            if (items.length) items[items.length - 1] = items[items.length - 1]!.replace(/<\/li>$/, `${nested}</li>`);
            else items.push(`<li>${nested}</li>`);
            continue;
          }
          let content = match[3]!;
          index += 1;
          while (index < lines.length && lines[index]!.trim() && !listItem.test(lines[index]!) && /^\s+/.test(lines[index]!)) content += ` ${lines[index++]!.trim()}`;
          items.push(`<li>${markdownInline(content)}</li>`);
        }
        const tag = ordered ? "ol" : "ul";
        return `<${tag}>${items.join("")}</${tag}>`;
      };
      out.push({ html: render(/^(\s*)/.exec(line)![1]!.length) });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && lines[index]!.trim() && !/^(#{1,6}\s|```|~~~|>|\s{0,3}(?:[-*+]|\d+[.)])\s)/.test(lines[index]!)) {
      paragraph.push(lines[index++]!);
      if (index < lines.length && /^(=+|-+)\s*$/.test(lines[index]!)) {
        // A setext underline belongs to the last line: give it back.
        index -= 1;
        paragraph.pop();
        break;
      }
    }
    if (!paragraph.length) {
      out.push({ html: `<p>${markdownInline(line.trim())}</p>` });
      index += 1;
      continue;
    }
    const html = paragraph.map((part, partIndex) => markdownInline(part.trim()) + (/ {2}$/.test(part) && partIndex < paragraph.length - 1 ? "<br />" : "")).join(" ").replace(/<br \/> /g, "<br />");
    out.push({ html: `<p>${html}</p>` });
  }
  return out;
}

function renderTextile(lines: string[]): RenderedLine[] {
  const out: RenderedLine[] = [];
  const blocks: string[][] = [];
  let group: string[] = [];
  for (const line of lines) {
    if (line.trim()) group.push(line);
    else if (group.length) { blocks.push(group); group = []; }
  }
  if (group.length) blocks.push(group);
  for (const block of blocks) {
    const first = block[0]!;
    const heading = /^h([1-6])(?:\([^)]*\))?\.\s+(.*)$/.exec(first);
    if (heading) {
      const level = Number(heading[1]);
      const text = [heading[2]!, ...block.slice(1)].join(" ");
      out.push({ html: `<h${level}>${textileInline(text)}</h${level}>`, heading: { level, text } });
      continue;
    }
    if (/^bq\.\s+/.test(first)) {
      out.push({ html: `<blockquote><p>${textileInline(joinWrapped([first.replace(/^bq\.\s+/, ""), ...block.slice(1)]))}</p></blockquote>` });
      continue;
    }
    if (block.every((line) => /^[*#]+\s+/.test(line))) {
      const ordered = first.startsWith("#");
      const tag = ordered ? "ol" : "ul";
      out.push({ html: `<${tag}>${block.map((line) => `<li>${textileInline(line.replace(/^[*#]+\s+/, ""))}</li>`).join("")}</${tag}>` });
      continue;
    }
    out.push({ html: `<p>${textileInline(joinWrapped([first.replace(/^p\.\s+/, ""), ...block.slice(1)]))}</p>` });
  }
  return out;
}

// ---------------------------------------------------------------- headings

/** A plain-text line that reads as a chapter heading. */
export function isChapterHeading(line: string) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > MAX_HEADING_LENGTH) return false;
  if (CJK_CHAPTER.test(trimmed)) return true;
  if (!CHAPTER_WORD.test(trimmed)) return false;
  // "Chapter 3", "CHAPTER III. The Return", "Prologue"; not a sentence that
  // happens to start with "Part of the problem ...".
  if (CHAPTER_NUMBER.test(trimmed)) return !/[.!?]\s+\p{Ll}/u.test(trimmed.slice(0, 60)) || trimmed.length <= 40;
  return /^(?:prologue|pr[oó]logo|epilogue|ep[ií]logo|prolog|epilog)\b[\s.:!-]*\S{0,40}$/i.test(trimmed);
}

function renderChapter(title: string, bodyHtml: string, headingHtml?: string) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><meta charset="utf-8" /><title>${escapeXml(title)}</title></head>
<body>${headingHtml ? `\n${headingHtml}` : ""}
${bodyHtml}
</body></html>`;
}

function chapterRecord(index: number, title: string, xhtml: string): LyceumTextualChapter {
  const number = String(index + 1).padStart(3, "0");
  return { id: `chapter-${number}`, href: `text/chapter-${number}.xhtml`, title, xhtml, mediaType: "application/xhtml+xml" };
}

function normalizeNewlines(text: string) {
  return text.replace(/\r\n?/g, "\n").replace(/[\u2028\u2029]/g, "\n");
}

/** Markdown/Textile: chapters at the top heading level present. */
function splitMarkupChapters(rendered: RenderedLine[], fallbackTitle: string, detectHeadings: boolean): LyceumTextualChapter[] {
  const levels = rendered.filter((item) => item.heading).map((item) => item.heading!.level);
  // One h1 (the book title) followed by h2 chapters splits on h2.
  const top = levels.length ? minOf(levels) : 0;
  const splitLevel = levels.filter((level) => level === top).length === 1 && levels.some((level) => level === top + 1) ? top + 1 : top;
  const chapters: Array<{ title: string; parts: string[] }> = [];
  let current: { title: string; parts: string[] } = { title: fallbackTitle, parts: [] };
  for (const item of rendered) {
    if (detectHeadings && item.heading && item.heading.level <= splitLevel && current.parts.some((part) => !/^<h[1-6]>/.test(part) || item.heading!.level === splitLevel)) {
      if (current.parts.length) chapters.push(current);
      current = { title: item.heading.text.replace(/[*_`]/g, ""), parts: [] };
    } else if (item.heading && !current.parts.length && current.title === fallbackTitle) {
      current.title = item.heading.text.replace(/[*_`]/g, "");
    }
    current.parts.push(item.html);
  }
  if (current.parts.length || !chapters.length) chapters.push(current);
  return chapters.map((chapter, index) => chapterRecord(index, chapter.title || `${fallbackTitle} ${index + 1}`, renderChapter(chapter.title, chapter.parts.join("\n"))));
}

/**
 * Splits plain text into chapters. Text before the first heading becomes its
 * own chapter, so nothing is dropped.
 */
export function splitTextChapters(text: string, fallbackTitle: string, options: TxtStructureOptions = {}): LyceumTextualChapter[] {
  const normalized = normalizeNewlines(text);
  const lines = normalized.split("\n");
  const analysis = analyzeText(normalized);
  const formatting = options.formatting && options.formatting !== "auto" ? options.formatting : analysis.formatting;
  const paragraphType = options.paragraphType && options.paragraphType !== "auto" ? options.paragraphType : analysis.paragraphType;
  const detectHeadings = options.detectHeadings !== false;

  if (formatting === "markdown") return splitMarkupChapters(renderMarkdown(lines), fallbackTitle, detectHeadings);
  if (formatting === "textile") return splitMarkupChapters(renderTextile(lines), fallbackTitle, detectHeadings);

  // A heading must stand on its own: a short line with a blank line (or the
  // start of the text) before it, unless every line is its own paragraph.
  const headingIndexes: number[] = [];
  if (detectHeadings) {
    lines.forEach((line, index) => {
      if (!isChapterHeading(line)) return;
      const previousBlank = index === 0 || !lines[index - 1]!.trim();
      // In wrapped text a long line that runs on into the next one is the
      // start of a paragraph, not a heading.
      const nextBlank = index + 1 >= lines.length || !lines[index + 1]!.trim();
      const standsAlone = nextBlank || line.trim().length <= 40 || paragraphType === "single";
      if (standsAlone && (previousBlank || paragraphType === "single" || paragraphType === "print")) headingIndexes.push(index);
    });
  }

  const sections: Array<{ title: string; heading?: string; lines: string[] }> = [];
  const firstHeading = headingIndexes[0] ?? lines.length;
  const front = lines.slice(0, firstHeading);
  if (front.some((line) => line.trim()) || !headingIndexes.length) {
    sections.push({ title: fallbackTitle, lines: front });
  }
  headingIndexes.forEach((start, index) => {
    const end = headingIndexes[index + 1] ?? lines.length;
    // A subtitle line right after the heading ("CHAPTER I." / "The Return").
    let bodyStart = start + 1;
    let title = lines[start]!.trim();
    const next = lines[bodyStart]?.trim();
    if (next && next.length <= MAX_HEADING_LENGTH && !SENTENCE_END.test(next) && /^\S/.test(next) && (!lines[bodyStart + 1] || !lines[bodyStart + 1]!.trim()) && /[.:]$|^\S+\s+[IVXLCDM\d]+$/i.test(title)) {
      title = `${title} ${next}`;
      bodyStart += 1;
    }
    sections.push({ title, heading: title, lines: lines.slice(bodyStart, end) });
  });

  return sections.map((section, index) => {
    const body = paragraphBlocks(section.lines, paragraphType).map(renderPlainBlock).join("\n");
    const headingHtml = section.heading ? `<h1>${escapeXml(section.heading)}</h1>` : undefined;
    return chapterRecord(index, section.title || `${fallbackTitle} ${index + 1}`, renderChapter(section.title, body, headingHtml));
  });
}

/**
 * The source text as a reader sees it, for word counting: Markdown/Textile
 * syntax that renders as structure (list numbers, link targets, block
 * signatures) removed.
 */
export function readableSourceText(text: string, formatting: TxtAnalysis["formatting"]) {
  if (formatting === "plain") return text;
  if (formatting === "markdown") {
    return text
      .replace(/^\s*(?:\d+[.)]|[-*+])\s+/gm, "")
      .replace(/^```.*$/gm, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  }
  return text
    .replace(/^(?:h[1-6]|bq|p|fn\d+)(?:\([^)]*\))?\.\s+/gm, "")
    .replace(/^[*#]+\s+/gm, "")
    .replace(/"([^"]+)":\S+/g, "$1");
}
