import { describe, expect, it } from "vitest";
import { parseXmlDocument, serializeXml } from "../lib/lyceum/dom/sharedDom";
import { parseXmlTree, rewriteXml } from "../lib/lyceum/dom/xmlStream";
import { countWords, inspectXhtml, sanitizeHtmlDocumentDetailed } from "../lib/lyceum/epub/htmlSanitizer";
import { stripHtml } from "../lib/lyceum/textual";

const XHTML = 'xmlns="http://www.w3.org/1999/xhtml"';

describe("rewriteXml", () => {
  it.each([
    ["void, empty and nested elements", `<html ${XHTML}><head><title/></head><body><p/><br></br><img src="a.png"/><p>a<b>b</b>c</p></body></html>`],
    ["escapes in text and attributes", `<html ${XHTML}><body title="a &quot;b&quot; &lt;&amp;&#10;&#9;"><p>1 &lt; 2 &amp;&amp; 3 &gt; 2 &#x2014;</p></body></html>`],
    ["SVG and prefixed attributes", `<html ${XHTML} xmlns:epub="http://www.idpf.org/2007/ops"><body epub:type="bodymatter"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="a.png"/><title>x</title></svg><p xml:lang="pt">y</p></body></html>`],
    ["prefixed MathML", `<html ${XHTML} xmlns:m="http://www.w3.org/1998/Math/MathML"><body><m:math><m:mi>x</m:mi><m:mspace/></m:math></body></html>`],
    ["namespaces declared again below", `<html ${XHTML} xmlns:epub="http://www.idpf.org/2007/ops"><body><section xmlns:epub="http://www.idpf.org/2007/ops" epub:type="chapter" ${XHTML}>x</section></body></html>`],
    ["comments, CDATA and instructions", `<!-- out --><html ${XHTML}><body><!-- in --><style><![CDATA[a > b]]></style><?page 3?><p>x</p></body></html><!-- after -->`],
  ])("serialises like the DOM: %s", (_name, markup) => {
    expect(rewriteXml(markup).xml).toBe(serializeXml(parseXmlDocument(markup).documentElement));
  });

  it("drops an element with its content and reports the rewritten document", () => {
    const { xml, facts } = rewriteXml(`<html ${XHTML}><body><form id="f"><p id="in">x</p></form><p id="a"><a href="#b">y</a></p></body></html>`, {
      open: (element) => (element.localName === "form" ? "remove" : undefined),
    });
    expect(xml).toBe(`<html ${XHTML}><body><p id="a"><a href="#b">y</a></p></body></html>`);
    expect(facts.ids).toEqual(["a"]);
    expect(facts.references).toEqual([{ localName: "a", href: "#b" }]);
  });

  it("rejects malformed markup", () => {
    expect(() => rewriteXml("<html><p></html>")).toThrow();
    expect(() => parseXmlTree("<ncx>", "NCX")).toThrow(/NCX/);
  });

  it("validates markup that only the DOM can serialise", () => {
    const twoPrefixes = `<html ${XHTML} xmlns:a="urn:x" xmlns:b="urn:x"><body><p id="p" b:k="1">x</p></body></html>`;
    expect(inspectXhtml(twoPrefixes).facts?.ids).toEqual(["p"]);
  });
});

describe("streaming sanitizer", () => {
  it("removes active content, keeps self-closed anchors and fills a blank title", () => {
    const result = sanitizeHtmlDocumentDetailed(
      `<?xml version="1.0"?><html ${XHTML}><head><title/><script>x()</script></head><body onload="x()"><h1><a id="c1"/>One &amp; two</h1><table width="50%"><tr><td>&nbsp;z</td></tr></table></body></html>`,
      'Say "A & B"',
    );
    expect(result.mode).toBe("xml");
    expect(result.headingTitle).toBe("One & two");
    expect(result.xhtml).toContain('<title>Say "A &amp; B"</title>');
    expect(result.xhtml).toContain('<h1><a id="c1"></a>One &amp; two</h1>');
    expect(result.xhtml).toContain('<table style="width: 50%;">');
    expect(result.xhtml).not.toMatch(/script|onload/);
  });
});

describe("text helpers", () => {
  it("strips tags and collapses whitespace", () => {
    expect(stripHtml(" <p>a\u00a0 b</p>\n<p>c <> d</p> 1 < 2 ")).toBe("a b c <> d 1 < 2");
    expect(stripHtml("x<script>y()</script>z &lt;b&gt;w&lt;/b&gt;")).toBe("x z w");
  });

  it("counts tokens with a letter or digit in any script", () => {
    expect(countWords("— one, two… 3 \u00a0 ção 𝒳 猫 !? 🙂")).toBe(6);
  });
});
