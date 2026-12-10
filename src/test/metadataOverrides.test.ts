// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mergeDefinedBookMetadata } from "../lib/lyceum/schema/manifest";
import type { LyceumBookMetadata } from "../lib/lyceum/schema/types";

describe("metadata overrides", () => {
  it("drop structured entries that contradict a scalar override", () => {
    const base = {
      title: "Old",
      author: "Jane Doe",
      authorSort: "Doe, Jane",
      language: "en",
      titles: [{ value: "Old" }],
      creators: [{ value: "Jane Doe", role: "aut", fileAs: "Doe, Jane" }],
    } as unknown as LyceumBookMetadata;
    const merged = mergeDefinedBookMetadata(base, { title: "New", author: "Ana & Bob" });
    expect(merged.title).toBe("New");
    expect(merged.author).toBe("Ana & Bob");
    const titles = (merged as unknown as { titles?: Array<{ value: string }> }).titles ?? [];
    const creators = (merged as unknown as { creators?: Array<{ value: string }> }).creators ?? [];
    expect(titles.every((entry) => entry.value !== "Old")).toBe(true);
    expect(creators.every((entry) => entry.value !== "Jane Doe")).toBe(true);
  });
});
