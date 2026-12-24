import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ default: { app: { getPath: () => "/data" } } }));

const { catalogType, importableType, importableExtensions, titleFromFileName } = await import("./catalog-formats");

describe("which files are books", () => {
  it.each([
    ["/livros/a.pdf", "pdf"], ["/livros/a.EPUB", "epub"], ["/livros/a.mobi", "mobi"], ["/livros/a.azw", "azw"],
    ["/livros/a.prc", "prc"], ["/livros/a.azw4", "azw4"], ["/livros/a.fb2", "fb2"], ["/livros/a.fb2.zip", "fb2"],
    ["/livros/a.cbr", "cbr"], ["/livros/a.docx", "docx"], ["/livros/~$a.docx", null], ["/livros/a.jpg", null],
    ["/livros/a.zip", null],
  ])("%s", (file, type) => expect(catalogType(file)).toBe(type));

  it("takes text files only from its own folder", () => {
    expect(catalogType("/projeto/README.txt")).toBeNull();
    expect(catalogType("/projeto/index.html")).toBeNull();
    expect(catalogType(path.join("/data", "library", "conto.txt"))).toBe("txt");
    expect(catalogType(path.join("/data", "library", "pagina.htm"))).toBe("html");
    expect(importableType("/projeto/README.txt")).toBe("txt");
    expect(importableExtensions()).toEqual(expect.arrayContaining(["mobi", "txt", "cbr"]));
  });

  it("names a book after its file", () => {
    expect(titleFromFileName("/a/Dom Casmurro.mobi")).toBe("Dom Casmurro");
    expect(titleFromFileName("/a/Guerra e Paz.fb2.zip")).toBe("Guerra e Paz");
  });
});
