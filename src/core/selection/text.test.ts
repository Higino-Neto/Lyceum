import { describe, expect, it } from "vitest";
import { findSentenceBounds } from "./text";

const sentenceAt = (text: string, needle: string, lineStarts?: Set<number>) => {
  const bounds = findSentenceBounds(text, text.indexOf(needle), lineStarts);
  return bounds ? text.slice(bounds.start, bounds.end) : null;
};

describe("findSentenceBounds", () => {
  const text = "Il pleuvait. « Viens ici ! » dit-elle. Pourquoi pas ? Il partit.";

  it("finds the sentence around an offset, trimmed", () => {
    expect(sentenceAt(text, "pleuvait")).toBe("Il pleuvait.");
    expect(sentenceAt(text, "Pourquoi")).toBe("Pourquoi pas ?");
    expect(sentenceAt(text, "partit")).toBe("Il partit.");
  });

  it("keeps closing quotes with the sentence they end", () => {
    expect(sentenceAt('He said "stop." Then left.', "stop")).toBe('He said "stop."');
  });

  it("does not split at abbreviations followed by lowercase", () => {
    expect(sentenceAt("Use e.g. a fork here. Next one.", "fork")).toBe("Use e.g. a fork here.");
  });

  it("does not split decimals", () => {
    expect(sentenceAt("Pi is 3.14 roughly. Yes.", "roughly")).toBe("Pi is 3.14 roughly.");
  });

  it("treats PDF line starts as whitespace boundaries", () => {
    const pdf = "first line ends.Second sentence";
    const starts = new Set([pdf.indexOf("Second")]);
    expect(sentenceAt(pdf, "Second", starts)).toBe("Second sentence");
    expect(sentenceAt(pdf, "first", starts)).toBe("first line ends.");
    expect(sentenceAt(pdf, "Second")).toBe(pdf);
  });

  it("returns null for blank text", () => {
    expect(findSentenceBounds("   ", 1)).toBeNull();
    expect(findSentenceBounds("", 0)).toBeNull();
  });
});
