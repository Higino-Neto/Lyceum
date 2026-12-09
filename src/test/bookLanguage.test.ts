import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import { convertViaLyceum, readLyceumPackage } from "../lib/lyceum";
import { resolveBookLanguage } from "../lib/lyceum/metadata/bookLanguage";
import { convertPdfToEpub } from "../lib/pdf-to-epub/pipeline";

const tempRoots: string[] = [];
afterEach(() => tempRoots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

const FRENCH =
  "Le voyageur marchait sur la route et il pensait à la maison de son père. Dans le village, les enfants jouaient avec le chien et la mère les appelait pour le dîner. Il ne savait pas que la nuit serait longue, mais il était content de revenir chez lui avec ses amis.";
const ENGLISH =
  "The traveller walked along the road and he thought of the house of his father. In the village the children were playing with the dog, and their mother called them in for supper. He did not know that the night would be long, but he was glad to come home with his friends.";

async function pdfWith(text: string, setup?: (pdf: PDFDocument) => void) {
  const pdf = await PDFDocument.create();
  setup?.(pdf);
  const page = pdf.addPage([420, 595]);
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const words = text.replace(/[àéè]/g, (char) => ({ à: "a", é: "e", è: "e" })[char] ?? char).split(" ");
  let y = 540;
  for (let index = 0; index < words.length; index += 9) {
    page.drawText(words.slice(index, index + 9).join(" "), { x: 40, y, size: 11, font });
    y -= 14;
  }
  return new Uint8Array(await pdf.save()).buffer;
}

async function opfLanguage(epub: ArrayBuffer | Uint8Array) {
  const zip = await JSZip.loadAsync(epub);
  const opfName = Object.keys(zip.files).find((name) => name.endsWith(".opf"))!;
  const opf = await zip.file(opfName)!.async("string");
  const chapter = Object.keys(zip.files).find((name) => /text\/chapter-.*\.xhtml$/.test(name))!;
  const html = await zip.file(chapter)!.async("string");
  return { dc: /<dc:language>([^<]*)<\/dc:language>/.exec(opf)?.[1], lang: /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1] };
}

describe("book language", () => {
  it("prefers a declared language, then the text, and never invents a locale", () => {
    expect(resolveBookLanguage(["fr-CA"], ENGLISH)).toBe("fr-CA");
    expect(resolveBookLanguage([undefined, "und"], FRENCH)).toBe("fr");
    expect(resolveBookLanguage([undefined], "12 34")).toBe("und");
  });

  it("reads the PDF catalog language and falls back to the text, not pt-BR", async () => {
    const declared = await convertPdfToEpub(await pdfWith(ENGLISH, (pdf) => pdf.setLanguage("de-AT")));
    expect(await opfLanguage(declared.epub)).toEqual({ dc: "de-AT", lang: "de-AT" });

    const french = await convertPdfToEpub(await pdfWith(FRENCH));
    expect(await opfLanguage(french.epub)).toEqual({ dc: "fr", lang: "fr" });

    const english = await convertPdfToEpub(await pdfWith(ENGLISH));
    expect((await opfLanguage(english.epub)).dc).toBe("en");

    const unknown = await convertPdfToEpub(await pdfWith("1 2 3 4 5 6 7 8 9 10 11 12"));
    expect((await opfLanguage(unknown.epub)).dc).toBe("und");

    const chosen = await convertPdfToEpub(await pdfWith(FRENCH, (pdf) => pdf.setLanguage("de")), { language: "fr-BE" });
    expect((await opfLanguage(chosen.epub)).dc).toBe("fr-BE");
  }, 30000);

  it("detects the language of TXT and HTML imports without a declared one", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-lang-"));
    tempRoots.push(root);
    const txt = path.join(root, "livre.txt");
    fs.writeFileSync(txt, `${FRENCH}\n\n${FRENCH}\n`);
    await convertViaLyceum({ sourcePath: txt, sourceFormat: "txt", targetFormat: "txt", packageRoot: path.join(root, "txt.lyceum"), outputPath: path.join(root, "out.txt") });
    expect(readLyceumPackage(path.join(root, "txt.lyceum")).metadata.language).toBe("fr");

    const html = path.join(root, "page.html");
    fs.writeFileSync(html, `<!DOCTYPE html><html lang="es-MX"><head><title>T</title></head><body><p>${ENGLISH}</p></body></html>`);
    await convertViaLyceum({ sourcePath: html, sourceFormat: "html", targetFormat: "txt", packageRoot: path.join(root, "html.lyceum"), outputPath: path.join(root, "out2.txt") });
    expect(readLyceumPackage(path.join(root, "html.lyceum")).metadata.language).toBe("es-MX");

    const bare = path.join(root, "bare.html");
    fs.writeFileSync(bare, `<!DOCTYPE html><html><head><title>T</title></head><body><p>${ENGLISH}</p></body></html>`);
    await convertViaLyceum({ sourcePath: bare, sourceFormat: "html", targetFormat: "txt", packageRoot: path.join(root, "bare.lyceum"), outputPath: path.join(root, "out3.txt") });
    expect(readLyceumPackage(path.join(root, "bare.lyceum")).metadata.language).toBe("en");
  }, 30000);
});
