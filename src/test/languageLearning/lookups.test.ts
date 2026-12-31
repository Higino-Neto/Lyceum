import { describe, expect, it } from "vitest";
import { BOOK_WORD, createMemoryLanguageLearningRepository, type LookedUpWord } from "../../core/language-learning";

const word = (over: Partial<LookedUpWord> = {}): LookedUpWord => ({
  word: "appuient", lemma: "appuyer", language: "fr", sentence: "Ils appuient.", learned: false,
  addedAt: "2026-05-01T10:00:00.000Z", bookKey: "kindle:1", bookTitle: "Tome 1", ...over,
});

function setup() {
  let clock = Date.parse("2026-06-01T00:00:00.000Z");
  const repo = createMemoryLanguageLearningRepository({ now: () => new Date(clock += 1000).toISOString() });
  return {
    repo,
    bring: (...words: LookedUpWord[]) => repo.saveLookups("u", words),
    say: (state: "known" | "learning" | "ignored", key = "appuyer") => repo.setLemmaState("u", { language: "fr", key, label: key, state }),
    state: (key = "appuyer") => repo.loadKnowledge("u", "fr").lemmas[key]?.state,
    lookups: () => repo.listAnnotations("u").filter(({ category }) => category === BOOK_WORD),
  };
}

describe("words brought from a Kindle again", () => {
  it("brings every lookup once, whatever is brought again", () => {
    const { bring, lookups } = setup();
    const second = word({ word: "appuyer", addedAt: "2026-05-02T10:00:00.000Z", sentence: "" });
    expect(bring(word(), second)).toBe(2);
    expect(bring(word(), second)).toBe(0);
    expect(bring(second, word(), word({ addedAt: "2026-05-03T10:00:00.000Z", bookKey: "kindle:2" }))).toBe(1);
    expect(lookups()).toHaveLength(3);
  });

  it("keeps a word mastered here while the Kindle still has it to learn, even looked up again", () => {
    const { bring, say, state, lookups } = setup();
    bring(word());
    expect(state()).toBe("learning");
    say("known");
    bring(word(), word({ addedAt: "2026-07-01T10:00:00.000Z" }));
    expect(state()).toBe("known");
    expect(lookups()).toHaveLength(2);
  });

  it("follows the Kindle when a word is mastered there, once", () => {
    const { bring, say, state } = setup();
    bring(word());
    bring(word({ learned: true }));
    expect(state()).toBe("known");
    say("learning");
    bring(word({ learned: true }));
    expect(state()).toBe("learning");
  });

  it("has a word as mastered only when all of its forms are", () => {
    const { bring, state } = setup();
    bring(word({ learned: true }), word({ word: "appuyer", addedAt: "2026-05-02T10:00:00.000Z" }));
    expect(state()).toBe("learning");
    bring(word({ learned: true }), word({ word: "appuyer", addedAt: "2026-05-02T10:00:00.000Z", learned: true }));
    expect(state()).toBe("known");
  });

  it("asks who spoke last about a word the reader already knew", () => {
    const { bring, say, state } = setup();
    say("known");
    say("known", "aller");
    say("ignored", "paris");
    bring(word(), word({ word: "va", lemma: "aller", addedAt: "2026-08-01T10:00:00.000Z" }), word({ word: "Paris", lemma: "Paris", addedAt: "2026-08-02T10:00:00.000Z" }));
    expect([state(), state("aller"), state("paris")]).toEqual(["known", "learning", "ignored"]);
  });

  it("moves the lookups to the book once the library has it, and never back", () => {
    const { bring, lookups } = setup();
    bring(word());
    expect(bring(word({ bookKey: "hash", bookTitle: "Livre" }))).toBe(0);
    expect(lookups()[0]).toMatchObject({ documentId: "hash", chapterId: "Livre" });
    bring(word());
    expect(lookups()[0]).toMatchObject({ documentId: "hash" });
  });

  it("keeps what is no longer on the Kindle, and the language of a word filed elsewhere", () => {
    const { bring, lookups, repo } = setup();
    bring(word({ language: "en" }));
    repo.mergeKnowledge("u", { userId: "u", language: "en" }, "fr");
    bring();
    expect(lookups()[0]?.targetId).toBe("fr:appuyer");
    expect(bring(word({ language: "en" }))).toBe(0);
    expect(repo.loadKnowledge("u", "en").lemmas).toEqual({});
  });
});
