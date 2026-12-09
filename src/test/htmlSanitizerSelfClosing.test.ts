// @vitest-environment node
import { describe, expect, it } from "vitest";
import { expandSelfClosingTags, sanitizeHtmlDocument } from "../lib/lyceum/epub/htmlSanitizer";

describe("XHTML chapters parsed as HTML", () => {
  it("does not clone self-closed anchors (and their ids) into later blocks", () => {
    const xhtml = `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c</title></head><body><h2><a id="chap01"/>CHAPTER I.</h2><p>One</p><p>Two</p><div/><br/></body></html>`;
    const { xhtml: out } = sanitizeHtmlDocument(xhtml, "c");
    expect(out.match(/id="chap01"/g)).toHaveLength(1);
    expect(out).toMatch(/<a id="chap01"><\/a>CHAPTER I\./);
    expect(expandSelfClosingTags(`<br/><img src="a.png" /><span class="x"/>`)).toBe(`<br/><img src="a.png" /><span class="x"></span>`);
  });
});
