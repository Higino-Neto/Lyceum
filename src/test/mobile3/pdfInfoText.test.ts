import { describe, expect, it } from "vitest";
import { cleanPdfMetadata, decodePdfInfoString, isJunkPdfAuthor, isUnhelpfulPdfTitle, titleFromFileName } from "../../core/metadata/pdfInfoText";

describe("PDF info strings", () => {
  it("decodes literal strings with octal escapes", () => {
    expect(decodePdfInfoString("(Impress\\343o de foto de p\\341gina inteira)")).toBe("Impressão de foto de página inteira");
    expect(decodePdfInfoString("Impress\\343o")).toBe("Impressão");
    expect(decodePdfInfoString("(A \\(note\\) \\\\ end)")).toBe("A (note) \\ end");
  });

  it("decodes hex and UTF-16BE strings", () => {
    expect(decodePdfInfoString("<FEFF004C00F3006700690063006100>")).toBe("Lógica");
    expect(decodePdfInfoString("<48656C6C6F>")).toBe("Hello");
    expect(decodePdfInfoString("þÿ\u0000O\u0000i")).toBe("Oi");
  });

  it("keeps already decoded text", () => {
    expect(decodePdfInfoString("Crime e Castigo")).toBe("Crime e Castigo");
    expect(decodePdfInfoString("  Física\n Clássica ")).toBe("Física Clássica");
    expect(decodePdfInfoString(undefined)).toBe("");
  });

  it("flags junk authors", () => {
    for (const junk of ["Administrador", "admin", "User", "Usuário do Windows", "DESKTOP-4F3K2LQ", "Microsoft Office User", "user01"]) {
      expect(isJunkPdfAuthor(junk)).toBe(true);
    }
    for (const real of ["Fiódor Dostoiévski", "Robert Nystrom", "Halliday, Resnick"]) expect(isJunkPdfAuthor(real)).toBe(false);
  });

  it("flags file-like titles", () => {
    expect(isUnhelpfulPdfTitle("pdfcoffee.com statistical decisions")).toBe(true);
    expect(isUnhelpfulPdfTitle("Microsoft Word - capitulo1.docx")).toBe(true);
    expect(isUnhelpfulPdfTitle("relatorio_final_v2")).toBe(true);
    expect(isUnhelpfulPdfTitle("Untitled")).toBe(true);
    expect(isUnhelpfulPdfTitle("Crafting Interpreters")).toBe(false);
  });

  it("builds readable titles from file names", () => {
    expect(titleFromFileName("Crime_and-Punishment.pdf")).toBe("Crime and Punishment");
    expect(titleFromFileName("Crafting Interpreters (Robert Nystrom) (z-library.sk, 1lib.sk, z-lib.sk).pdf")).toBe("Crafting Interpreters (Robert Nystrom)");
    expect(titleFromFileName("ISO-9001-2015.pdf")).toBe("ISO 9001-2015");
  });

  it("cleans a whole record", () => {
    expect(cleanPdfMetadata({ title: "(Impress\\343o de foto)", author: "Administrador" }, "scan.pdf")).toEqual({ title: "Impressão de foto" });
    expect(cleanPdfMetadata({ title: "pdfcoffee.com statistical decisions", author: "Ana Souza" }, "pdfcoffee.com_statistical-decisions.pdf")).toEqual({ title: "statistical decisions", author: "Ana Souza" });
  });
});
