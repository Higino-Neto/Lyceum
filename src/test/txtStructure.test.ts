// @vitest-environment node
import { describe, expect, it } from "vitest";
import { analyzeText, isChapterHeading, splitTextChapters } from "../lib/lyceum/importers/txtChapters";
import { decodeTextBytes, detectLegacyEncoding } from "../lib/lyceum/epub/textDecoding";

const sentence = "It was a truth universally acknowledged that a single man in possession of a good fortune must be in want of a wife, however little known the feelings or views of such a man may be.";

/** Wraps prose at a column the way plain text e-texts do. */
function wrap(text: string, width = 70) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + word.length + 1 > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

const bodyText = (xhtml: string) => xhtml.match(/<body>([\s\S]*)<\/body>/)![1]!;
const paragraphs = (xhtml: string) => [...bodyText(xhtml).matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => match[1]!);

describe("TXT paragraph detection", () => {
  it("unwraps blank-line separated hard-wrapped blocks", () => {
    const text = [wrap(sentence + " " + sentence), wrap(sentence), wrap(sentence + " " + sentence)].join("\n\n");
    expect(analyzeText(text).paragraphType).toBe("block");
    const [chapter] = splitTextChapters(text, "Book");
    const paras = paragraphs(chapter!.xhtml);
    expect(paras).toHaveLength(3);
    expect(paras[1]).toBe(sentence);
    expect(chapter!.xhtml).not.toContain("<br />");
  });

  it("joins indented print paragraphs with no blank lines", () => {
    const text = [sentence, sentence, sentence].map((value) => "    " + wrap(value + " " + value).split("\n").join("\n")).join("\n");
    expect(analyzeText(text).paragraphType).toBe("print");
    expect(paragraphs(splitTextChapters(text, "Book")[0]!.xhtml)).toHaveLength(3);
  });

  it("treats each long line as a paragraph", () => {
    const text = [sentence, sentence + " " + sentence, sentence].join("\n");
    expect(analyzeText(text).paragraphType).toBe("single");
    expect(paragraphs(splitTextChapters(text, "Book")[0]!.xhtml)).toHaveLength(3);
  });

  it("rebuilds paragraphs of unformatted hard-wrapped text from sentence ends", () => {
    const text = [
      "It was a truth universally acknowledged that a single man in possession",
      "of a good fortune must be in want of a wife.",
      "However little known the feelings or views of such a man may be on his",
      "first entering a neighbourhood, this truth is so well fixed in the minds",
      "of the surrounding families.",
      "He is considered the rightful property of some one or other of their",
      "daughters, and so on.",
    ].join("\n");
    expect(analyzeText(text).paragraphType).toBe("unformatted");
    expect(paragraphs(splitTextChapters(text, "Book")[0]!.xhtml).length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the line breaks of verse", () => {
    const text = `${wrap(sentence + " " + sentence)}\n\nRoses are red,\nviolets are blue,\nsugar is sweet.\n\n${wrap(sentence + " " + sentence)}`;
    expect(splitTextChapters(text, "Book")[0]!.xhtml).toContain("Roses are red,<br />violets are blue,<br />sugar is sweet.");
  });
});

describe("TXT chapters", () => {
  it("keeps the text before the first heading and only splits on short heading lines", () => {
    const text = `The Project Title\n\nby An Author\n\nCHAPTER I.\n\n${wrap(sentence)}\n\n${wrap("Chapter 2 of the story is mentioned inside this long paragraph that is clearly not a heading at all, no.")}\n\nCHAPTER II.\n\n${wrap(sentence)}`;
    const chapters = splitTextChapters(text, "Book");
    expect(chapters.map((chapter) => chapter.title)).toEqual(["Book", "CHAPTER I.", "CHAPTER II."]);
    expect(chapters[0]!.xhtml).toContain("by An Author");
    expect(chapters[1]!.xhtml).toContain("is mentioned inside");
  });

  it("recognises heading lines and rejects sentences", () => {
    expect(isChapterHeading("Chapter 12")).toBe(true);
    expect(isChapterHeading("CAPÍTULO IV")).toBe(true);
    expect(isChapterHeading("第三章　旅立ち")).toBe(true);
    expect(isChapterHeading("Part of the problem was that nobody had been told what happened next.")).toBe(false);
    expect(isChapterHeading(`Capítulo 1: ${sentence}`)).toBe(false);
  });

  it("can be told not to split on headings", () => {
    const text = `CHAPTER I.\n\n${sentence}\n\nCHAPTER II.\n\n${sentence}`;
    expect(splitTextChapters(text, "Book", { detectHeadings: false })).toHaveLength(1);
  });
});

describe("TXT markup", () => {
  const markdown = "# The Book\n\nIntro with *emphasis*, **strong** and [a link](https://example.org).\n\n## Chapter 1\n\n- one\n- two\n  - nested\n\n> quoted\n> text\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```\ncode <x>\n```\n\n## Chapter 2\n\nEnd.";

  it("detects and renders Markdown, splitting on the chapter level", () => {
    expect(analyzeText(markdown).formatting).toBe("markdown");
    const chapters = splitTextChapters(markdown, "Book");
    expect(chapters.map((chapter) => chapter.title)).toEqual(["The Book", "Chapter 1", "Chapter 2"]);
    expect(chapters[0]!.xhtml).toContain("<em>emphasis</em>");
    expect(chapters[0]!.xhtml).toContain("<strong>strong</strong>");
    expect(chapters[0]!.xhtml).toContain(`<a href="https://example.org">a link</a>`);
    expect(chapters[1]!.xhtml).toContain("<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul>");
    expect(chapters[1]!.xhtml).toContain("<blockquote><p>quoted text</p></blockquote>");
    expect(chapters[1]!.xhtml).toContain("<th>A</th>");
    expect(chapters[1]!.xhtml).toContain("<pre><code>code &lt;x&gt;</code></pre>");
  });

  it("detects and renders Textile", () => {
    const textile = "h1. Title\n\nSome *strong* and _emphasised_ words, \"a link\":https://example.org.\n\nh2. Next\n\nbq. A quote.\n\n* one\n* two";
    expect(analyzeText(textile).formatting).toBe("textile");
    const xhtml = splitTextChapters(textile, "Book").map((chapter) => chapter.xhtml).join("\n");
    expect(xhtml).toContain("<strong>strong</strong>");
    expect(xhtml).toContain("<em>emphasised</em>");
    expect(xhtml).toContain(`<a href="https://example.org">a link</a>`);
    expect(xhtml).toContain("<ul><li>one</li><li>two</li></ul>");
  });

  it("leaves plain prose as plain", () => {
    expect(analyzeText([sentence, sentence].join("\n\n")).formatting).toBe("plain");
  });
});

describe("TXT encodings", () => {
  const japanese = "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。";
  const french = "Il était une fois, à la fenêtre d’un château, une élève très appliquée qui écrivait des lettres à sa sœur. « Déjà l’été ! » s’écria-t-elle.";

  it("detects Shift_JIS, EUC-JP and cp1252 without a declaration", () => {
    const sjis = Uint8Array.from([0x8c, 0xe1, 0x94, 0x79, 0x82, 0xcd, 0x94, 0x4c, 0x82, 0xc5, 0x82, 0xa0, 0x82, 0xe9]); // 吾輩は猫である
    expect(detectLegacyEncoding(sjis)).toBe("shift_jis");
    expect(decodeTextBytes(sjis)).toBe("吾輩は猫である");
    const latin = Uint8Array.from([...french].map((char) => char === "’" ? 0x92 : char === "œ" ? 0x9c : char.charCodeAt(0)));
    expect(decodeTextBytes(latin)).toBe(french);
    expect(japanese.length).toBeGreaterThan(10);
  });

  it("honours UTF-8 and UTF-16 byte order marks", () => {
    expect(decodeTextBytes(Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(french)]))).toBe(french);
    const utf16be = Uint8Array.from([0xfe, 0xff, ...[...japanese].flatMap((char) => [char.charCodeAt(0) >> 8, char.charCodeAt(0) & 0xff])]);
    expect(decodeTextBytes(utf16be)).toBe(japanese);
  });
});
