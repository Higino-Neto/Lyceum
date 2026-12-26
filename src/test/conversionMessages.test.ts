import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import i18next from "i18next";
import { translateConversionMessage } from "../features/conversion/conversionMessages";

describe("conversion message translation", () => {
  afterEach(async () => {
    await i18next.changeLanguage("pt-BR");
  });

  it("translates pipeline warnings with captured values", async () => {
    await i18next.changeLanguage("en");
    expect(translateConversionMessage("Imagem não encontrada: OEBPS/img/a.png")).toBe("Image not found: OEBPS/img/a.png");
    expect(translateConversionMessage("12 caractere(s) foram substituídos por falta de suporte da fonte PDF."))
      .toBe("12 character(s) were replaced because the PDF font does not support them.");
  });

  it("keeps a book-title prefix and leaves unknown messages untouched", async () => {
    await i18next.changeLanguage("en");
    expect(translateConversionMessage("Dom Casmurro: Capitulo nao encontrado: ch1.xhtml")).toBe("Dom Casmurro: Chapter not found: ch1.xhtml");
    expect(translateConversionMessage("Something else")).toBe("Something else");
  });

  it("has a translation for every step the pipeline reports in Portuguese", async () => {
    await i18next.changeLanguage("en");
    const steps = new Set<string>();
    for (const folder of ["src/lib/lyceum", "src/lib/epub-to-pdf", "src/lib/pdf-to-epub"]) {
      for (const file of fs.readdirSync(folder, { recursive: true, encoding: "utf8" })) {
        if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
        const source = fs.readFileSync(path.join(folder, file), "utf8");
        for (const [, text] of source.matchAll(/(?:onProgress(?:\?\.)?|progress)\([^"`\n]*["`]([^"`\n]+)["`]/g)) {
          steps.add(text.replace(/\$\{[^}]+\}/g, "3"));
        }
      }
    }
    const portuguese = [...steps].filter((step) => /^(?:Len|Conver|Grava|Livro|Docum|Mont|Extra|Otimi|Prepara|Valida|Pagina(?!ting)|PDF pronto|\d+ paginas)/.test(step) && !/^Convert(?:ing)|^Document /.test(step));
    expect(portuguese.length).toBeGreaterThan(10);
    expect(portuguese.filter((step) => translateConversionMessage(step) === step)).toEqual([]);
  });

  it("translates what stops a conversion", async () => {
    await i18next.changeLanguage("en");
    expect(translateConversionMessage("Conversao cancelada")).toBe("Conversion canceled");
    expect(translateConversionMessage("Arquivo de origem nao encontrado no disco")).toBe("The original file was not found on the disk");
    expect(translateConversionMessage("AZW3 invalido gerado pelo Lyceum: sem texto")).toBe("The AZW3 file came out broken: sem texto");
  });
});
