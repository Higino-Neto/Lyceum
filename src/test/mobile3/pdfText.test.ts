import { describe, expect, it } from "vitest";
import { findInText, matchItemRanges, normalizePageText, normalizeQuery } from "../../mobile/reader/pdf/surface/pdfText";

describe("PDF page text search", () => {
  const page = normalizePageText([
    { str: "A educação", hasEOL: true },
    { str: "é uma ação" },
    { str: " coletiva. ﬁm" },
  ]);

  it("ignores accents, case and ligatures", () => {
    expect(findInText(page.text, normalizeQuery("Educacao"))).toHaveLength(1);
    expect(findInText(page.text, normalizeQuery("UMA ACAO"))).toHaveLength(1);
    expect(findInText(page.text, normalizeQuery("fim"))).toHaveLength(1);
  });

  it("finds words across a line break", () => {
    expect(findInText(page.text, normalizeQuery("educação é"))).toHaveLength(1);
  });

  it("maps a match back to the characters of each text item", () => {
    const [[start, end]] = findInText(page.text, normalizeQuery("educação é"));
    const ranges = matchItemRanges(page, start, end);
    expect(ranges.get(0)).toEqual([2, 10]);
    expect(ranges.get(1)).toEqual([0, 1]);
  });
});
