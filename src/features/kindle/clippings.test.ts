import { describe, expect, it } from "vitest";
import { cleanHeading, parseClippings, parseClippingDate } from "./clippings";

const file = (...entries: string[]) => `\uFEFF${entries.join("\r\n==========\r\n")}\r\n==========\r\n`;

describe("parseClippings", () => {
  it("reads passages in the language of the device", () => {
    const read = parseClippings(file(
      "Dune (Dune Chronicles) (Herbert, Frank)\r\n- Your Highlight on page 12 | Location 123-125 | Added on Monday, March 3, 2025 9:04:11 PM\r\n\r\nFear is the mind-killer.",
      "Dom Casmurro (Machado de Assis)\r\n- Seu destaque na página 5 | posição 72-73 | Adicionado: segunda-feira, 3 de março de 2025 21:04:11\r\n\r\nUma noite destas",
      "L'Étranger (Albert Camus)\r\n- Votre surlignement à l'emplacement 10-11 | Ajouté le mardi 4 mars 2025 08:00:00\r\n\r\nAujourd'hui",
      "Der Prozess (Franz Kafka)\r\n- Ihre Markierung bei Position 200-201 | Hinzugefügt am Montag, 3. März 2025 21:04:11\r\n\r\nJemand",
      "Ficciones (Jorge Luis Borges)\r\n- Tu subrayado en la posición 300-301 | Añadido el lunes, 3 de marzo de 2025 21:04:11\r\n\r\nEl universo",
    ));
    expect(read.map(({ title, author, page, start, end }) => ({ title, author, page, start, end }))).toEqual([
      { title: "Dune (Dune Chronicles)", author: "Herbert, Frank", page: 12, start: 123, end: 125 },
      { title: "Dom Casmurro", author: "Machado de Assis", page: 5, start: 72, end: 73 },
      { title: "L'Étranger", author: "Albert Camus", page: null, start: 10, end: 11 },
      { title: "Der Prozess", author: "Franz Kafka", page: null, start: 200, end: 201 },
      { title: "Ficciones", author: "Jorge Luis Borges", page: null, start: 300, end: 301 },
    ]);
    const evening = new Date(2025, 2, 3, 21, 4, 11).toISOString();
    expect(read.map(({ addedAt }) => addedAt)).toEqual([evening, evening, new Date(2025, 2, 4, 8).toISOString(), evening, evening]);
  });

  it("keeps the longer of a passage marked twice, its note, and leaves bookmarks out", () => {
    const read = parseClippings(file(
      "B (A)\r\n- Your Highlight on Location 10-11 | Added on Monday, March 3, 2025 9:00:00 PM\r\n\r\none two",
      "B (A)\r\n- Your Highlight on Location 10-12 | Added on Monday, March 3, 2025 9:01:00 PM\r\n\r\none two three",
      "B (A)\r\n- Your Note on Location 12 | Added on Monday, March 3, 2025 9:02:00 PM\r\n\r\nmine",
      "B (A)\r\n- Your Bookmark on Location 40 | Added on Monday, March 3, 2025 9:03:00 PM\r\n\r\n",
      "B (A)\r\n- Your Note on Location 90 | Added on Monday, March 3, 2025 9:02:00 PM\r\n\r\nalone",
    ));
    expect(read.map(({ text, note }) => [text, note])).toEqual([["one two three", "mine"], ["", "alone"]]);
  });

  it("says nothing of a date it cannot read", () => {
    expect(parseClippingDate("2025")).toBeNull();
  });
});

describe("names of the books", () => {
  it("keeps the title and the author, without what the file name adds", () => {
    expect(cleanHeading("Aristotles Revenge (Edward Feser) (z-library.sk, 1lib.sk, z-lib.sk)", "Edward Feser")).toEqual({ title: "Aristotles Revenge", author: "Edward Feser" });
    expect(cleanHeading("O império final (Brandon Sanderson) (z-library.sk, 1lib.sk, z-lib", null)).toEqual({ title: "O império final", author: "Brandon Sanderson" });
    expect(cleanHeading("Qadehar le Sorcier (Le livre des étoiles 1) (Erik LHomme) (Z-Library)", "L'Homme, Erik")).toEqual({ title: "Qadehar le Sorcier (Le livre des étoiles 1)", author: "L'Homme, Erik" });
    expect(cleanHeading("Dune (Dune Chronicles, Book 1)", "Unknown")).toEqual({ title: "Dune (Dune Chronicles, Book 1)", author: null });
  });
});
