// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  countBodyWords,
  expandSelfClosingTags,
  numericEntitiesForXml,
  parseContentDocument,
  sanitizeHtmlDocument,
  sanitizeHtmlDocumentDetailed,
  wordLossWarning,
} from "../lib/lyceum/epub/htmlSanitizer";
import { htmlToPlainText } from "../lib/lyceum/textual";

const xhtml = (head: string, body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head>${head}</head><body>${body}</body></html>`;

describe("XHTML chapters are parsed as XML", () => {
  it("keeps the body when the head has an empty self-closed <title/>", () => {
    const body = "<h1>Chapter One</h1><p>It was a bright cold day in April.</p><p>The clocks were striking thirteen.</p>";
    const result = sanitizeHtmlDocumentDetailed(xhtml("<title/>", body), "Chapter One");
    expect(result.mode).toBe("xml");
    expect(result.xhtml).toContain("<p>It was a bright cold day in April.</p>");
    expect(result.outputWords).toBe(result.inputWords);
  });

  it("does not clone self-closed anchors (and their ids) and keeps empty spans and breaks", () => {
    const body = `<h2><a id="chap01"/>CHAPTER I.</h2><p>One<span class="x"/> two<br/>three</p><p>Four</p><div/>`;
    const { xhtml: out } = sanitizeHtmlDocument(xhtml("<title>c</title>", body), "c");
    expect(out.match(/id="chap01"/g)).toHaveLength(1);
    expect(out).toMatch(/<a id="chap01"(?:\s*\/>|><\/a>)CHAPTER I\./);
    expect(out).toMatch(/One<span class="x"(?:\s*\/>|><\/span>) two<br\s*\/>three/);
  });

  it("parses HTML named entities without falling back to the HTML parser", () => {
    expect(numericEntitiesForXml("caf&eacute;&nbsp;&amp; &bogus;")).toBe("caf&#233;&#160;&amp; &amp;bogus;");
    const result = sanitizeHtmlDocumentDetailed(xhtml("<title>T</title>", "<p>Caf&eacute; cr&egrave;me&nbsp;&mdash; ok</p>"), "T");
    expect(result.mode).toBe("xml");
    expect(result.xhtml).toContain("Café crème — ok");
  });

  it("recovers malformed XHTML with the HTML parser and says why", () => {
    const broken = xhtml("<title>T</title>", "<p>Unclosed <b>bold<p>Next <a id=\"n\"/>anchor</p>");
    const parsed = parseContentDocument(broken);
    expect(parsed.mode).toBe("html");
    expect(parsed.xmlError).toBeTruthy();
    const result = sanitizeHtmlDocumentDetailed(broken, "T");
    expect(result.mode).toBe("html");
    expect(result.xhtml.match(/id="n"/g)).toHaveLength(1);
    expect(result.outputWords).toBe(result.inputWords);
  });

  it("parses plain HTML (no XHTML namespace) with the HTML parser", () => {
    expect(parseContentDocument("<html><body><p>Hi<br>there</p></body></html>").mode).toBe("html");
    expect(expandSelfClosingTags(`<br/><img src="a.png" /><span class="x"/>`)).toBe(`<br/><img src="a.png" /><span class="x"></span>`);
  });

  it("handles a huge single chapter in linear time", () => {
    const paragraphs = Array.from({ length: 30000 }, (_, index) => `<p>Paragraph ${index} with some words in it.</p>`).join("");
    const started = Date.now();
    const result = sanitizeHtmlDocumentDetailed(xhtml("<title>Big</title>", `<h1>Big</h1>${paragraphs}`), "Big");
    expect(result.outputWords).toBe(result.inputWords);
    expect(Date.now() - started).toBeLessThan(10000);
  }, 30000);
});

describe("text loss invariant", () => {
  it("warns loudly above 1% loss and stays quiet otherwise", () => {
    expect(wordLossWarning("x", 1000, 995)).toBeUndefined();
    expect(wordLossWarning("ch.xhtml", 1000, 690)).toMatch(/^TEXT LOSS: ch\.xhtml kept 690 of 1000 words \(31\.0% lost\)/);
    expect(wordLossWarning("tiny", 10, 0)).toBeUndefined();
    expect(countBodyWords(xhtml("<title>Head words</title>", "<p>one two</p><p>three</p>"))).toBe(3);
  });

  it("renders block structure as plain text", () => {
    expect(htmlToPlainText(xhtml("<title>x</title>", "<h1>Title</h1><p>Line one<br/>line two</p><ul><li>a</li><li>b &amp; c</li></ul>")))
      .toBe("Title\n\nLine one\nline two\n\na\n\nb & c");
  });
});
