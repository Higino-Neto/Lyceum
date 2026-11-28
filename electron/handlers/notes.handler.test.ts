import { describe, expect, it } from "vitest";
import { parseAnchorInput, parseCreateInput, parseUpdateInput } from "./notes.handler";

describe("notes IPC validation", () => {
  it("accepts a highlight from a PDF selection", () => {
    const input = parseCreateInput({
      source: { key: "hash", kind: "book", title: "Book", fileType: "pdf", filePath: "/b.pdf" },
      color: "pink",
      anchors: [{ sourceKey: "hash", locator: { format: "pdf", page: 2, rects: [] }, excerpt: "x", position: 1.4, page: 2 }],
    });
    expect(input.anchors?.[0].position).toBe(1);
    expect(input.body).toBe("");
  });

  it("rejects bad colours, locators and sources", () => {
    expect(() => parseCreateInput({ color: "red" })).toThrow();
    expect(() => parseAnchorInput({ sourceKey: "a", locator: { format: "epub", cfi: "x" }, position: 0 })).toThrow();
    expect(() => parseCreateInput({ source: { key: "w", kind: "web", title: "T", url: "javascript:alert(1)" } })).toThrow();
    expect(() => parseUpdateInput({ tags: "a" })).toThrow();
  });

  it("keeps omitted fields undefined on update", () => {
    expect(parseUpdateInput({ body: "text" })).toEqual({ title: undefined, body: "text", color: undefined, tags: undefined });
  });
});
