// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { decideWebTab, type WebTabResolver } from "./decideWebTab";

const prose = "<p>" + "Reading research papers on a screen works best when the page is calm. ".repeat(10) + "</p>";
const article = `<html lang="en"><head><title>Calm</title></head><body><article><h1>Calm</h1>${prose}${prose}</article></body></html>`;
const notebook = `<html><head><meta name="generator" content="Jupyter Book 1.0">
  <script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js"></script></head>
  <body><article><h1>Linear regression</h1>${prose}${prose}<div class="cell_output">0.98</div></article></body></html>`;

function resolver(result: Awaited<ReturnType<WebTabResolver["webResolve"]>>, rendered?: Awaited<ReturnType<WebTabResolver["webRender"]>>): WebTabResolver {
  return {
    webResolve: vi.fn(async () => result),
    webRender: vi.fn(async () => rendered ?? { type: "error" as const, code: "empty" }),
  };
}

describe("decideWebTab", () => {
  it("opens papers as PDFs", async () => {
    const document = { fileHash: "h", title: "Paper", filePath: "/p.pdf" };
    expect(await decideWebTab("https://arxiv.org/abs/1", resolver({ type: "pdf", document, url: "x" }), { liveAvailable: true }))
      .toEqual({ kind: "pdf", document });
  });

  it("uses the reading view for a plain article", async () => {
    const decision = await decideWebTab("https://example.org/post", resolver({ type: "html", html: article, url: "https://example.org/post", title: "Calm" }), { liveAvailable: true });
    expect(decision.kind).toBe("reader");
  });

  it("opens interactive books live", async () => {
    const decision = await decideWebTab("https://book.example/", resolver({ type: "html", html: notebook, url: "https://book.example/", title: null }), { liveAvailable: true });
    expect(decision).toEqual({ kind: "live", reason: "interactive" });
  });

  it("falls back to the live page instead of 'not an article'", async () => {
    const decision = await decideWebTab("https://app.example/", resolver({ type: "html", html: "<html><body><div id=app></div></body></html>", url: "https://app.example/", title: null }), { liveAvailable: true });
    expect(decision).toEqual({ kind: "live", reason: "no-article" });
  });

  it("tries the live page when the fetch is refused, but not for invalid addresses", async () => {
    expect(await decideWebTab("https://paywall.example/", resolver({ type: "error", code: "http", status: 403 }), { liveAvailable: true }))
      .toEqual({ kind: "live", reason: "unreachable" });
    expect(await decideWebTab("nope", resolver({ type: "error", code: "invalidUrl" }), { liveAvailable: true }))
      .toEqual({ kind: "error", code: "invalidUrl", httpStatus: undefined });
  });

  it("keeps the reading-view-only behaviour without live pages", async () => {
    const empty = resolver({ type: "html", html: "<html><body><div id=app></div></body></html>", url: "https://app.example/", title: null }, { type: "html", html: article, url: "https://app.example/", title: null });
    expect((await decideWebTab("https://app.example/", empty, { liveAvailable: false })).kind).toBe("reader");
    expect(empty.webRender).toHaveBeenCalled();
    expect(await decideWebTab("https://x.example/", resolver({ type: "error", code: "http", status: 500 }), { liveAvailable: false }))
      .toEqual({ kind: "error", code: "http", httpStatus: 500 });
    // A notebook still has an article to read when live pages are unavailable.
    expect((await decideWebTab("https://book.example/", resolver({ type: "html", html: notebook, url: "https://book.example/", title: null }), { liveAvailable: false })).kind).toBe("reader");
  });
});
