import { describe, expect, it } from "vitest";
import { fileNameFor } from "./naming";

describe("fileNameFor", () => {
  it("leaves out what no system takes in a file name", () => {
    expect(fileNameFor("What: is / this?")).toBe("What is this");
    expect(fileNameFor("..hidden")).toBe("hidden");
    expect(fileNameFor(" ?? ")).toBe("");
    expect([...fileNameFor("á".repeat(400))]).toHaveLength(180);
  });
});
