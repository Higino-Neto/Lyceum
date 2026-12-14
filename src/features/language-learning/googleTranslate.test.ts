import { describe, expect, it, vi } from "vitest";
import { buildGoogleTranslateUrl, googleTranslateWebUrl, parseGoogleTranslateResponse, translateWithGoogle } from "./googleTranslate";

describe("Google Translate", () => {
  it("builds the request with Google's language codes", () => {
    const url = new URL(buildGoogleTranslateUrl("maison", "und", "zh", "pt"));
    expect(url.searchParams.get("sl")).toBe("auto");
    expect(url.searchParams.get("tl")).toBe("zh-CN");
    expect(url.searchParams.get("q")).toBe("maison");
    expect(url.searchParams.getAll("dt")).toEqual(["t", "bd", "md", "rm"]);
    expect(googleTranslateWebUrl("a b", "fr", "pt")).toContain("text=a+b");
  });

  it("joins sentences and keeps dictionary groups", () => {
    const result = parseGoogleTranslateResponse({
      sentences: [{ trans: "O tempo está bom. ", orig: "Il fait beau. " }, { trans: "Eu saio.", orig: "Je sors." }, { src_translit: "" }],
      src: "fr",
      dict: [{ pos: "verbo", terms: ["correr", "executar"] }, { pos: "x", terms: [] }],
      definitions: [{ pos: "verb", entry: [{ gloss: "move fast" }] }],
    }, "auto", "pt");
    expect(result.text).toBe("O tempo está bom. Eu saio.");
    expect(result.source).toBe("fr");
    expect(result.dictionary).toEqual([{ pos: "verbo", terms: ["correr", "executar"] }]);
    expect(result.definitions).toEqual([{ pos: "verb", glosses: ["move fast"] }]);
  });

  it("fails on empty answers and rate limits", async () => {
    expect(() => parseGoogleTranslateResponse({ sentences: [] }, "fr", "pt")).toThrow("EMPTY_TRANSLATION");
    const limited = vi.fn(async () => new Response("", { status: 429 }));
    await expect(translateWithGoogle("x", "fr", "pt", limited as unknown as typeof fetch)).rejects.toThrow("RATE_LIMITED");
  });
});
