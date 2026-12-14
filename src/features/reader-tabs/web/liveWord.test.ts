import { describe, expect, it } from "vitest";
import { guessLiveLanguage, loadSiteLanguage, resolveLiveWord, saveSiteLanguage, withDictionaryLemma } from "./liveWord";

describe("liveWord", () => {
  it("prefers the declared language and normalizes it", () => {
    expect(guessLiveLanguage("fr-FR", "")).toBe("fr");
    expect(guessLiveLanguage("fre", "")).toBe("fr");
    expect(guessLiveLanguage(null, "")).toBe("und");
    const french = "Le chat est dans la maison et il ne veut pas sortir parce que la pluie tombe sur le jardin depuis le matin et les enfants sont avec leur mère qui lit un livre pour eux dans la cuisine.";
    expect(guessLiveLanguage(null, french)).toBe("fr");
  });

  it("files a word under the same lemma key as the learning reader", () => {
    const english = resolveLiveWord("Running", "Running every morning keeps her calm.", "", "en");
    expect(english.kind).toBe("word");
    expect(english.form).toBe("Running");
    expect(english.key).toBe(english.lemma.toLocaleLowerCase());
    // German keeps the case of nouns in lemma keys.
    const german = resolveLiveWord("Haus", "Das Haus ist alt.", "", "de");
    expect(german.key).toBe(german.lemma);
  });

  it("uses context to find attested lemmas (French suffix rules)", () => {
    const target = resolveLiveWord("maisons", "Les maisons sont belles.", "Une maison est belle.", "fr");
    expect(target.kind).toBe("word");
    expect(target.lemma).toBe("maison");
    expect(target.key).toBe("maison");
  });

  it("treats several words as a phrase", () => {
    const target = resolveLiveWord("tout à fait", "C'est tout à fait vrai.", "", "fr");
    expect(target.kind).toBe("phrase");
    expect(target.form).toBe("tout à fait");
  });

  it("takes the dictionary lemma only when the engine kept the surface form", () => {
    const engine = resolveLiveWord("courait", "Le chat courait.", "", "fr");
    expect(engine.lemma).toBe("courait");
    expect(withDictionaryLemma(engine, "courir")).toMatchObject({ lemma: "courir", key: "courir", form: "courait" });
    const lemmatized = { ...engine, lemma: "maison", key: "maison", form: "maisons" };
    expect(withDictionaryLemma(lemmatized, "maisonnette")).toBe(lemmatized);
    expect(withDictionaryLemma(engine, undefined)).toBe(engine);
  });

  it("treats an elided article as part of the context, not of the word", () => {
    expect(resolveLiveWord("L’éclatement", "L’éclatement de la bulle.", "", "fr")).toMatchObject({ kind: "word", form: "éclatement" });
    expect(resolveLiveWord("qu'il", "Je pense qu'il vient.", "", "fr")).toMatchObject({ kind: "word", form: "il" });
  });

  it("remembers a language per site", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
    saveSiteLanguage("https://www.lemonde.fr/article", "fr", storage);
    expect(loadSiteLanguage("https://www.lemonde.fr/other", storage)).toBe("fr");
    expect(loadSiteLanguage("https://d2l.ai/", storage)).toBeNull();
    saveSiteLanguage("https://www.lemonde.fr/", null, storage);
    expect(loadSiteLanguage("https://www.lemonde.fr/other", storage)).toBeNull();
  });
});
