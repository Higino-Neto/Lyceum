import JSZip from "jszip";
import { expect, it } from "vitest";
import { parseEpubBufferToTextual } from "../lib/lyceum/importers/epubImporter";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

it("keeps the images a comic shows without listing them in the package", async () => {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file("META-INF/container.xml", `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file("OEBPS/content.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>Comic</dc:title><dc:language>en</dc:language></metadata><manifest><item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="p1"/></spine></package>`);
  zip.file("OEBPS/p1.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title></head><body><img src="images/1.png" alt=""/><img src="images/gone.png" alt=""/></body></html>`);
  zip.file("OEBPS/images/1.png", PNG);

  const parsed = await parseEpubBufferToTextual(await zip.generateAsync({ type: "nodebuffer" }));
  const images = (parsed.textual.resources ?? []).filter((resource) => resource.mediaType === "image/png");
  expect(images.map((image) => image.href)).toEqual([expect.stringContaining("images/1.png")]);
  // An image that is nowhere in the file still gets its warning.
  expect(parsed.warnings.join("\n")).toContain("images/gone.png");
  expect(parsed.warnings.join("\n")).not.toContain("images/1.png");
});
