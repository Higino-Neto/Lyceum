// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { embedArticleImages, estimateReadingMinutes, extractArticle, sanitizeArticleHtml } from "./webArticle";

const paragraph = "Reading research papers on a screen works best when the page is calm and the text is large. ".repeat(6);

describe("webArticle", () => {
  it("extracts the article and resolves relative URLs", () => {
    const html = `<html lang="en"><head><title>Calm Reading</title></head><body>
      <nav>Menu</nav>
      <article><h1>Calm Reading</h1><p>${paragraph}</p><p>${paragraph}</p>
      <img src="/figure.png" alt="Figure"><a href="/next">Next</a></article>
      <footer>Footer</footer></body></html>`;
    const article = extractArticle(html, "https://example.org/posts/calm");
    expect(article?.title).toBe("Calm Reading");
    expect(article?.contentHtml).toContain('src="https://example.org/figure.png"');
    expect(article?.contentHtml).toContain('href="https://example.org/next"');
    expect(article?.contentHtml).not.toContain("Menu");
  });

  it("returns null for pages without a real article", () => {
    expect(extractArticle("<html><body><p>Short</p></body></html>", "https://example.org")).toBeNull();
  });

  it("strips scripts, handlers, styles and unsafe links", () => {
    const clean = sanitizeArticleHtml(
      '<p style="color:red" onclick="x()">a<script>alert(1)</script><a href="javascript:x()">j</a><img src="file:///x.png"><iframe src="https://x.org"></iframe></p>',
    );
    expect(clean).not.toMatch(/script|onclick|style=|javascript:|iframe|file:/);
    expect(clean).toContain("<a>j</a>");
  });

  it("embeds fetched images and drops the ones that fail", async () => {
    const html = '<p><img src="https://x.org/a.png"><img src="https://x.org/b.png"></p>';
    const result = await embedArticleImages(html, async (url) => (url.endsWith("a.png") ? "data:image/png;base64,AQID" : null));
    expect(result).toContain("data:image/png;base64,AQID");
    expect(result).not.toContain("b.png");
  });

  it("estimates reading time", () => {
    expect(estimateReadingMinutes(100)).toBe(1);
    expect(estimateReadingMinutes(12650)).toBe(10);
  });
});
