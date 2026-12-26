import { describe, expect, it } from "vitest";
import { renderBookCover } from "./bookCover";

const linesOf = (svg: string) => (svg.match(/<g fill="#f?e?[^"]*" transform="translate\([\d.]+ [\d.]+\) scale/g) ?? []).length;

describe("cover of a book that has none", () => {
  it("is always the same for the same title", () => {
    expect(renderBookCover("Dom Casmurro", "Machado de Assis")).toBe(renderBookCover("Dom Casmurro", "Machado de Assis"));
    expect(renderBookCover("Dom Casmurro")).not.toBe(renderBookCover("Quincas Borba"));
  });

  it("draws accents as shapes, so no font has to be installed", () => {
    expect(renderBookCover("Memórias Póstumas de Brás Cubas", "João Guimarães")).not.toContain("<text");
  });

  it("leaves other scripts to the fonts of the system, escaped", () => {
    const svg = renderBookCover("Я<b>", "諫山創");
    expect(svg).toContain("<text");
    expect(svg).toContain("Я&lt;b&gt;");
    expect(svg).not.toContain("<b>");
  });

  it("breaks long titles in lines and keeps every letter inside of the cloth", () => {
    const svg = renderBookCover("Introduction_to_Algorithms and Data Structures for the Working Programmer, Third Edition, Revised", "A");
    const starts = [...svg.matchAll(/<g fill="[^"]+" transform="translate\(([\d.]+) /g)].map((match) => Number(match[1]));
    expect(linesOf(svg)).toBeGreaterThan(3);
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(135 - 92 - 1);
    expect(renderBookCover("word ".repeat(400))).toContain("</svg>");
    expect(renderBookCover("")).toContain("</svg>");
  });
});
