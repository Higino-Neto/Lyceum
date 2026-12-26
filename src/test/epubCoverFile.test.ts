// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { readBookCover, setBookCoverInFile } from "../lib/lyceum/metadata/fileMetadata";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-cover-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const picture = (color: string, format: "png" | "jpeg") =>
  sharp({ create: { width: 60, height: 90, channels: 3, background: color } }).toFormat(format).toBuffer();

async function colorOf(data: Buffer | Uint8Array) {
  const { dominant } = await sharp(data).stats();
  return dominant.r > dominant.b ? "red" : "blue";
}

async function epub(name: string, withCover: boolean) {
  const zip = new AdmZip();
  zip.addFile("mimetype", Buffer.from("application/epub+zip"));
  zip.addFile("META-INF/container.xml", Buffer.from('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'));
  zip.addFile("OEBPS/content.opf", Buffer.from(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title><dc:identifier id="id">x</dc:identifier><dc:language>pt</dc:language></metadata><manifest>${withCover ? '<item id="pic" href="art/front.jpg" media-type="image/jpeg" properties="cover-image"/>' : ""}<item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`));
  zip.addFile("OEBPS/c.xhtml", Buffer.from('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>a</p></body></html>'));
  if (withCover) zip.addFile("OEBPS/art/front.jpg", await picture("blue", "jpeg"));
  const file = path.join(dir, name);
  zip.writeZip(file);
  return file;
}

describe("a new cover in the file of an EPUB", () => {
  it.each([["replaces the picture the book already shows", true], ["is added when there was none", false]])("%s", async (_, withCover) => {
    const file = await epub(`${withCover}.epub`, withCover);
    const image = path.join(dir, "new.png");
    fs.writeFileSync(image, await picture("red", "png"));
    const result = await setBookCoverInFile(file, "epub", image, {});
    expect(result.success).toBe(true);
    const cover = await readBookCover(file, "epub");
    expect(await colorOf(cover!.data as Buffer)).toBe("red");
    if (withCover) {
      const kept = new AdmZip(file).getEntries().find((entry) => entry.entryName === "OEBPS/art/front.jpg")!.getData();
      expect((await sharp(kept).metadata()).format).toBe("jpeg");
      expect(await colorOf(kept)).toBe("red");
    }
  });
});
