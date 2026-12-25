import { describe, expect, it } from "vitest";
import { parseFacets } from "./catalog";
import { authorKey, displayName, groupAuthorSpellings, sortName, sortTitle } from "./naming";
import { joinPeople, joinTags, splitPeople, splitTags } from "./valueLists";

describe("value lists", () => {
  it("keeps a comma inside a tag through a round trip", () => {
    for (const tags of [["Física", "Óptica"], ["Contos, franceses", "Clássicos"], ["Contos, franceses"]]) {
      expect(splitTags(joinTags(tags))).toEqual(tags);
    }
  });
  it("drops repeated and empty values", () => {
    expect(splitTags("a, A, , b")).toEqual(["a", "b"]);
    expect(splitPeople("Ana & Beto; Caio")).toEqual(["Ana", "Beto", "Caio"]);
    expect(joinPeople(["Ana", "", "Beto"])).toBe("Ana & Beto");
  });
});

describe("names", () => {
  it("reads the form of the catalogs", () => {
    expect(displayName("Assis, Machado de, 1839-1908.")).toBe("Machado de Assis");
    expect(displayName("Tolkien, J. R. R.")).toBe("J. R. R. Tolkien");
    expect(displayName("Martin Luther King, Jr.")).toBe("Martin Luther King, Jr.");
  });
  it("sorts by surname", () => {
    expect(sortName("Machado de Assis")).toBe("Assis, Machado de");
    expect(sortName("João Silva Neto")).toBe("Silva Neto, João");
    expect(sortName("Platão")).toBe("Platão");
  });
  it("moves the article only when the language has it", () => {
    expect(sortTitle("O Senhor dos Anéis", "pt-BR")).toBe("Senhor dos Anéis, O");
    expect(sortTitle("L'Étranger", "fr")).toBe("Étranger, L'");
    expect(sortTitle("Lautrec", "fr")).toBe("Lautrec");
    expect(sortTitle("A Brief History", undefined)).toBe("A Brief History");
  });
  it("finds the spellings of one person", () => {
    expect(authorKey("Assis, Machado de")).toBe(authorKey("Machado de Assis"));
    const groups = groupAuthorSpellings([{ name: "Assis, Machado de", count: 1 }, { name: "Machado de Assis", count: 4 }, { name: "Eça", count: 2 }]);
    expect(groups.map((group) => group.map((author) => author.name))).toEqual([["Machado de Assis", "Assis, Machado de"]]);
  });
});

it("keeps only facets that exist, with text values", () => {
  expect(parseFacets({ tag: ["a", 3], evil: ["x"], author: [] })).toEqual({ tag: ["a"] });
});
