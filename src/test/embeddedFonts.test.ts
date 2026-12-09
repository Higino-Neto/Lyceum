// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { afterEach, describe, expect, it } from "vitest";
import { convertViaLyceum } from "../lib/lyceum";
import { deobfuscateFont, obfuscateIdpf, parseEncryptionXml, IDPF_OBFUSCATION } from "../lib/lyceum/epub/fontObfuscation";
import { readMobiBook } from "../lib/lyceum/mobi/mobiReader";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function tempDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-fonts-"));
  roots.push(root);
  return root;
}

const IDENTIFIER = "urn:uuid:0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
/** A font-shaped payload: TrueType signature, then deterministic bytes. */
const FONT = Uint8Array.from({ length: 4096 }, (_, index) => (index < 4 ? [0, 1, 0, 0][index]! : (index * 31 + 7) & 0xff));

function fontEpub(file: string, language = "en", direction?: "rtl") {
  const zip = new AdmZip();
  zip.addFile("mimetype", Buffer.from("application/epub+zip"));
  zip.addFile("META-INF/container.xml", Buffer.from(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`));
  zip.addFile("META-INF/encryption.xml", Buffer.from(`<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${IDPF_OBFUSCATION}"/><enc:CipherData><enc:CipherReference URI="OEBPS/fonts/serif.ttf"/></enc:CipherData></enc:EncryptedData></encryption>`));
  zip.addFile("OEBPS/content.opf", Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${IDENTIFIER}</dc:identifier><dc:title>Fonts</dc:title><dc:language>${language}</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="font" href="fonts/serif.ttf" media-type="font/ttf"/>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine${direction ? ` page-progression-direction="${direction}"` : ""}><itemref idref="c1"/></spine>
</package>`));
  zip.addFile("OEBPS/nav.xhtml", Buffer.from(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Nav</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">One</a></li></ol></nav></body></html>`));
  zip.addFile("OEBPS/style.css", Buffer.from(`@font-face { font-family: "Book Serif"; src: url(fonts/serif.ttf) format("truetype"); } body { font-family: "Book Serif", serif; }`));
  zip.addFile("OEBPS/fonts/serif.ttf", Buffer.from(obfuscateIdpf(FONT, IDENTIFIER)));
  const words = Array.from({ length: 50 }, (_, index) => `word${index}`).join(" ");
  zip.addFile("OEBPS/c1.xhtml", Buffer.from(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title><link rel="stylesheet" href="style.css"/></head><body><h1>One</h1><p>${words}</p></body></html>`));
  zip.writeZip(file);
}

function exthStrings(azw3: Buffer) {
  const recordZero = azw3.readUInt32BE(78);
  const mobiLength = azw3.readUInt32BE(recordZero + 16 + 4);
  const exth = recordZero + 16 + mobiLength;
  expect(azw3.toString("latin1", exth, exth + 4)).toBe("EXTH");
  const count = azw3.readUInt32BE(exth + 8);
  const values = new Map<number, string>();
  let offset = exth + 12;
  for (let index = 0; index < count; index += 1) {
    const type = azw3.readUInt32BE(offset);
    const length = azw3.readUInt32BE(offset + 4);
    values.set(type, azw3.toString("utf8", offset + 8, offset + length));
    offset += length;
  }
  return values;
}

describe("embedded fonts", () => {
  it("reads encryption.xml and reverses IDPF obfuscation", () => {
    const map = parseEncryptionXml(`<encryption><EncryptedData><EncryptionMethod Algorithm="${IDPF_OBFUSCATION}"/><CipherData><CipherReference URI="OEBPS/fonts/a%20b.ttf"/></CipherData></EncryptedData></encryption>`);
    expect(map.get("OEBPS/fonts/a b.ttf")).toBe(IDPF_OBFUSCATION);
    const obfuscated = obfuscateIdpf(FONT, IDENTIFIER);
    expect(Buffer.from(obfuscated.subarray(0, 4)).equals(Buffer.from(FONT.subarray(0, 4)))).toBe(false);
    expect(Buffer.from(deobfuscateFont(obfuscated, IDPF_OBFUSCATION, ["other", IDENTIFIER])!).equals(Buffer.from(FONT))).toBe(true);
  });

  it("writes de-obfuscated fonts to EPUB without an encryption.xml", async () => {
    const dir = tempDir();
    const source = path.join(dir, "fonts.epub");
    fontEpub(source);
    const output = path.join(dir, "out.epub");
    await convertViaLyceum({ sourcePath: source, sourceFormat: "epub", targetFormat: "epub", outputPath: output, packageRoot: path.join(dir, "pkg") });
    const zip = new AdmZip(output);
    expect(zip.getEntries().some((entry) => entry.entryName === "META-INF/encryption.xml")).toBe(false);
    const font = zip.getEntries().find((entry) => entry.entryName.endsWith("serif.ttf"))!;
    expect(font.getData().equals(Buffer.from(FONT))).toBe(true);
  }, 30_000);

  it("embeds fonts in AZW3 as FONT records referenced from the CSS, with EXTH 528", async () => {
    const dir = tempDir();
    const source = path.join(dir, "fonts.epub");
    fontEpub(source);
    const output = path.join(dir, "out.azw3");
    await convertViaLyceum({ sourcePath: source, sourceFormat: "epub", targetFormat: "azw3", outputPath: output, packageRoot: path.join(dir, "pkg") });
    const azw3 = fs.readFileSync(output);
    const records = azw3.readUInt16BE(76);
    const offsets = Array.from({ length: records }, (_, index) => azw3.readUInt32BE(78 + index * 8));
    expect(offsets.filter((offset) => azw3.toString("latin1", offset, offset + 4) === "FONT")).toHaveLength(1);
    expect(exthStrings(azw3).get(528)).toBe("true");
    const book = readMobiBook(azw3);
    const font = book.resources.find((resource) => resource.mediaType.startsWith("font/"));
    expect(font && Buffer.from(font.data).equals(Buffer.from(FONT))).toBe(true);
    const css = book.resources.filter((resource) => resource.mediaType === "text/css").map((resource) => Buffer.from(resource.data).toString("utf8")).join("\n");
    expect(css).toMatch(/@font-face/);
  }, 30_000);

  it("marks right-to-left books in EXTH 525/527", async () => {
    const dir = tempDir();
    const source = path.join(dir, "rtl.epub");
    fontEpub(source, "ar", "rtl");
    const output = path.join(dir, "rtl.azw3");
    await convertViaLyceum({ sourcePath: source, sourceFormat: "epub", targetFormat: "azw3", outputPath: output, packageRoot: path.join(dir, "pkg") });
    const exth = exthStrings(fs.readFileSync(output));
    expect(exth.get(527)).toBe("rtl");
    expect(exth.get(525)).toBe("horizontal-rl");
    expect(exth.get(524)).toBe("ar");
  }, 30_000);
});
