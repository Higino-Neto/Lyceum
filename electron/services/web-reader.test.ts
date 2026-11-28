import { describe, expect, it } from "vitest";
import {
  buildArticleDocument,
  decodeHtml,
  fileStemFromUrl,
  findCitationPdfUrl,
  findDocumentTitle,
  isPdfBytes,
  resolveFetchTarget,
  safeFileStem,
  WebReaderError,
} from "./web-reader";

describe("web-reader helpers", () => {
  it("sends arXiv ids straight to the PDF and rejects non-web input", () => {
    expect(resolveFetchTarget("arXiv:1706.03762")).toEqual({ url: "https://arxiv.org/pdf/1706.03762", preferPdf: true });
    expect(resolveFetchTarget("10.1038/nature14539")).toEqual({ url: "https://doi.org/10.1038/nature14539", preferPdf: false });
    expect(() => resolveFetchTarget("file:///etc/passwd")).toThrow(WebReaderError);
    expect(() => resolveFetchTarget(42)).toThrow(WebReaderError);
  });

  it("finds the citation PDF and resolves relative links", () => {
    const html = `<html><head>
      <meta name="citation_title" content="Attention Is All You Need">
      <meta content="/content/paper.pdf" name="citation_pdf_url" />
    </head><body></body></html>`;
    expect(findCitationPdfUrl(html, "https://example.org/abs/1")).toBe("https://example.org/content/paper.pdf");
    expect(findDocumentTitle(html)).toBe("Attention Is All You Need");
  });

  it("falls back to alternate PDF links and ignores unsafe schemes", () => {
    expect(findCitationPdfUrl('<head><link rel="alternate" type="application/pdf" href="https://x.org/a.pdf"></head>', "https://x.org"))
      .toBe("https://x.org/a.pdf");
    expect(findCitationPdfUrl('<head><meta name="citation_pdf_url" content="javascript:alert(1)"></head>', "https://x.org")).toBeNull();
    expect(findDocumentTitle("<head><title> Hello &amp; welcome </title></head>")).toBe("Hello & welcome");
  });

  it("sniffs PDFs and decodes declared charsets", () => {
    expect(isPdfBytes(new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(isPdfBytes(new TextEncoder().encode("<html>"))).toBe(false);
    const latin1 = Uint8Array.from([0x63, 0x61, 0x66, 0xe9]);
    expect(decodeHtml(latin1, "text/html; charset=ISO-8859-1")).toBe("café");
  });

  it("builds safe names and escaped documents", () => {
    expect(safeFileStem('a/b:c*d?"e"  ')).toBe("a b c d e");
    expect(fileStemFromUrl("https://x.org/files/My%20Paper.pdf")).toBe("My Paper");
    const doc = buildArticleDocument({ title: "<T>", byline: null, url: "https://x.org/?a=1&b=2", contentHtml: "<p>Body</p>" });
    expect(doc).toContain("<title>&lt;T&gt;</title>");
    expect(doc).toContain("https://x.org/?a=1&amp;b=2");
    expect(doc).toContain("<p>Body</p>");
  });
});
