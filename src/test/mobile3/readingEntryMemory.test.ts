import { describe, expect, it } from "vitest";
import { bookKey, isNetworkFailure, rememberedCategory, rememberEntry, suggestedStartPage } from "../../mobile/readingEntryMemory";

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

describe("reading entry memory", () => {
  it("suggests the next start page and keeps the category per book", () => {
    const storage = memoryStorage();
    const key = bookKey(" Dom Quixote ");
    expect(suggestedStartPage(key, storage)).toBeUndefined();
    rememberEntry(key, { categoryId: "c1", endPage: 40 }, storage);
    expect(suggestedStartPage(key, storage)).toBe("40");
    rememberEntry(key, { categoryId: "", endPage: undefined }, storage);
    expect(rememberedCategory(key, storage)).toBe("c1");
    expect(suggestedStartPage(key, storage)).toBe("40");
  });
  it("treats unreachable-server errors as queueable", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkFailure(new Error("duplicate key value"))).toBe(false);
  });
});
