import { afterEach, describe, expect, it } from "vitest";
import { say, setMainTextLanguage } from "./main-text";

afterEach(() => setMainTextLanguage("en"));

describe("text of the main process", () => {
  it("is Portuguese only for an interface in Portuguese", () => {
    for (const language of ["pt-BR", "pt-br", "pt"]) {
      setMainTextLanguage(language);
      expect(say("File not found", "Arquivo não encontrado")).toBe("Arquivo não encontrado");
    }
    for (const language of ["en-US", "de", "fr", ""]) {
      setMainTextLanguage(language);
      expect(say("File not found", "Arquivo não encontrado")).toBe("File not found");
    }
  });
});
