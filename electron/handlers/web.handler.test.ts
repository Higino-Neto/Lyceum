import { describe, expect, it, vi } from "vitest";
import { createWebResolver, type WebHandlerDependencies } from "./web.handler";

function response(body: string | Uint8Array, init: { status?: number; contentType?: string; url?: string } = {}) {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return {
    ok: (init.status ?? 200) < 400,
    status: init.status ?? 200,
    url: init.url ?? "",
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? init.contentType ?? null : null) },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

const PDF = new TextEncoder().encode("%PDF-1.7 fake");

function dependencies(routes: Record<string, ReturnType<typeof response>>): WebHandlerDependencies {
  return {
    fetch: vi.fn(async (url: string) => {
      const route = routes[url];
      if (!route) throw new Error(`unexpected ${url}`);
      return route;
    }),
    openPdf: vi.fn(async (_bytes: Uint8Array, stem: string) => ({ fileHash: "h", title: stem, filePath: `/papers/${stem}.pdf`, fileType: "pdf" as const })),
    renderPage: vi.fn(async (url: string) => ({ html: "<html><head><title>Rendered</title></head></html>", url })),
    saveToLibrary: vi.fn(async (fileName: string) => ({ success: true as const, duplicate: false, fileName })),
    openExternal: vi.fn(async () => undefined),
  };
}

describe("createWebResolver", () => {
  it("opens a DOI landing page's citation PDF named after the paper", async () => {
    const deps = dependencies({
      "https://doi.org/10.1234/abc": response(
        '<html><head><meta name="citation_title" content="A Paper"><meta name="citation_pdf_url" content="/a.pdf"></head></html>',
        { contentType: "text/html", url: "https://pub.org/article/1" },
      ),
      "https://pub.org/a.pdf": response(PDF, { contentType: "application/pdf" }),
    });
    const result = await createWebResolver(deps).resolve("10.1234/abc");
    expect(result).toMatchObject({ type: "pdf", document: { title: "A Paper" } });
  });

  it("falls back to the landing page when the PDF is paywalled", async () => {
    const deps = dependencies({
      "https://pub.org/x": response('<head><meta name="citation_pdf_url" content="https://pub.org/x.pdf"><title>X</title></head>', { contentType: "text/html" }),
      "https://pub.org/x.pdf": response("<html>login</html>", { contentType: "text/html" }),
    });
    const result = await createWebResolver(deps).resolve("https://pub.org/x");
    expect(result).toMatchObject({ type: "html", title: "X", url: "https://pub.org/x" });
  });

  it("reports HTTP errors, unsupported content and invalid input", async () => {
    const deps = dependencies({
      "https://x.org/404": response("missing", { status: 404, contentType: "text/html" }),
      "https://x.org/img": response("png", { contentType: "image/png" }),
    });
    const resolver = createWebResolver(deps);
    expect(await resolver.resolve("https://x.org/404")).toEqual({ type: "error", code: "http", status: 404 });
    expect(await resolver.resolve("https://x.org/img")).toEqual({ type: "error", code: "unsupported", status: undefined });
    expect(await resolver.resolve("file:///etc/passwd")).toEqual({ type: "error", code: "invalidUrl", status: undefined });
  });

  it("saves articles as escaped HTML documents and validates input", async () => {
    const deps = dependencies({});
    const resolver = createWebResolver(deps);
    expect(await resolver.saveArticle({ title: "T/1", url: "https://x.org", contentHtml: "<p>a</p>" })).toMatchObject({ success: true });
    expect(deps.saveToLibrary).toHaveBeenCalledWith("T 1.html", expect.anything());
    expect(await resolver.saveArticle({ title: "T", url: "javascript:x", contentHtml: "" })).toEqual({ success: false, error: "INVALID_INPUT" });
    expect(await resolver.openExternal("javascript:alert(1)")).toBe(false);
    const written = "https://arxiv.org/abs/1607.06450v1?context=cs#top";
    expect(await resolver.openExternal(written)).toBe(true);
    expect(deps.openExternal).toHaveBeenLastCalledWith(written);
  });

  it("embeds images as data URLs and refuses non-images", async () => {
    const deps = dependencies({
      "https://x.org/a.png": response(Uint8Array.from([1, 2, 3]), { contentType: "image/png" }),
      "https://x.org/page": response("<html>", { contentType: "text/html" }),
    });
    const resolver = createWebResolver(deps);
    expect(await resolver.fetchImage("https://x.org/a.png")).toBe("data:image/png;base64,AQID");
    expect(await resolver.fetchImage("https://x.org/page")).toBeNull();
    expect(await resolver.fetchImage("file:///a.png")).toBeNull();
  });
});
