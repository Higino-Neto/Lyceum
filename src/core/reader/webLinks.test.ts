import { describe, expect, it } from "vitest";
import { parseWebLinkInput, webLocationKey } from "./webLinks";

describe("parseWebLinkInput", () => {
  it("recognizes DOIs in their common spellings", () => {
    for (const value of ["10.1038/nature14539", "doi:10.1038/nature14539", "https://doi.org/10.1038/nature14539"]) {
      expect(parseWebLinkInput(value)).toEqual({ kind: "doi", doi: "10.1038/nature14539", url: "https://doi.org/10.1038/nature14539" });
    }
  });

  it("recognizes arXiv ids and links", () => {
    expect(parseWebLinkInput("1706.03762")).toMatchObject({ kind: "arxiv", id: "1706.03762" });
    expect(parseWebLinkInput("arXiv:1706.03762v5")).toMatchObject({ kind: "arxiv", id: "1706.03762v5" });
    expect(parseWebLinkInput("arxiv:hep-th/9901001")).toMatchObject({ kind: "arxiv", id: "hep-th/9901001" });
    expect(parseWebLinkInput("https://arxiv.org/pdf/1706.03762.pdf")).toMatchObject({ kind: "arxiv", id: "1706.03762" });
  });

  it("recognizes URLs and bare hosts but not plain searches", () => {
    expect(parseWebLinkInput("https://example.org/a?b=1")).toEqual({ kind: "url", url: "https://example.org/a?b=1" });
    expect(parseWebLinkInput("www.example.org/paper")).toEqual({ kind: "url", url: "https://www.example.org/paper" });
    expect(parseWebLinkInput("example.com")).toEqual({ kind: "url", url: "https://example.com/" });
    expect(parseWebLinkInput("dom casmurro")).toBeNull();
    expect(parseWebLinkInput("Dostoiévski")).toBeNull();
    expect(parseWebLinkInput("livro.pdf")).toBeNull();
    expect(parseWebLinkInput("javascript:alert(1)")).toBeNull();
    expect(parseWebLinkInput("file:///etc/passwd")).toBeNull();
  });

  it("builds fragment-free tab keys", () => {
    expect(webLocationKey("https://example.org/a#section")).toBe("web:https://example.org/a");
  });
});
