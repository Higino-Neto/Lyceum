import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { briefInDefinitions, briefOf, dictionaryFor } from "../../core/dictionary-packs/brief";
import type { PackEntry, PackLookupResult } from "../../core/dictionary-packs";

const entry = (more: object) => ({ word: "verre", pos: "noun", ipa: ["/vɛʁ/"], senses: [{ gloss: "glass" }], translations: [], ...more }) as unknown as PackEntry;
const result = (entries: PackEntry[], lang = "fr") => ({ found: true, query: "verre", lang, target: "pt", entries }) as unknown as PackLookupResult;

describe("the short meaning of a word", () => {
  it("comes from the dictionary the language of the app asks for", () => {
    const packs = ["en", "pt", "fr"];
    expect(dictionaryFor("fr", "pt", packs)).toEqual({ id: "wiktionary-fr", definitions: false });
    expect(dictionaryFor("en", "en", packs)).toEqual({ id: "wiktionary-en", definitions: false });
    expect(dictionaryFor("pt", "pt", packs)).toEqual({ id: "definitions-pt", definitions: true });
    expect(dictionaryFor("fr", "fr", packs)).toBeNull();
    expect(dictionaryFor("ja", "pt", packs)).toBeNull();
  });

  it("is a translation, or the definition in English without one", () => {
    expect(briefOf(result([entry({ translations: [{ word: "vidro" }, { word: "copo" }] })]), "pt")).toMatchObject({ meanings: ["vidro", "copo"], language: "pt", english: ["glass"] });
    expect(briefOf(result([entry({})]), "pt")).toMatchObject({ meanings: ["glass"], language: "en", english: [] });
    expect(briefOf({ ...result([]), found: false }, "pt")).toBeNull();
  });

  it("finds a Portuguese word by its form", async () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE def (id INTEGER PRIMARY KEY, key TEXT, word TEXT, pos TEXT, ipa TEXT, glosses TEXT); CREATE TABLE form (key TEXT, lemma TEXT);
      INSERT INTO def VALUES (1, 'abater', 'abater', 'verb', NULL, '["derrubar"]'); INSERT INTO form VALUES ('abateu', 'abater');`);
    const run = { all: async (sql: string, params: Array<string | number>) => db.prepare(sql).all(...params) as Record<string, unknown>[] };
    expect(await briefInDefinitions(run, { word: "abateu", lemma: "abateu", lang: "pt" })).toMatchObject({ word: "abater", meanings: ["derrubar"], language: "pt" });
    expect(await briefInDefinitions(run, { word: "xyz", lemma: "xyz", lang: "pt" })).toBeNull();
  });
});
