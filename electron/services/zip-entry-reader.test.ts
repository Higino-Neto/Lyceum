import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { afterAll, describe, expect, it } from "vitest";
import { ZipEntryReader } from "./zip-entry-reader";
import { parseEpubStreamUrl } from "./epubStreamSource";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-entry-reader-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ZipEntryReader", () => {
  it("reads stored and deflated entries without loading the whole archive", async () => {
    const zip = new AdmZip();
    zip.addFile("mimetype", Buffer.from("application/epub+zip"));
    const chapter = "<html><body>" + "Le sorcier marchait. ".repeat(2000) + "</body></html>";
    zip.addFile("OEBPS/Text/chapitre 1.xhtml", Buffer.from(chapter, "utf8"));
    zip.addFile("META-INF/container.xml", Buffer.from("<container/>"));
    const file = path.join(dir, "book.epub");
    zip.writeZip(file);

    const reader = await ZipEntryReader.open(file);
    expect((await reader.read("mimetype"))?.toString()).toBe("application/epub+zip");
    expect((await reader.read("OEBPS/Text/chapitre 1.xhtml"))?.toString("utf8")).toBe(chapter);
    expect((await reader.read("meta-inf/CONTAINER.xml"))?.toString()).toBe("<container/>");
    expect(await reader.read("missing.xhtml")).toBeNull();
  });

  it("rejects files that are not zips", async () => {
    const file = path.join(dir, "not-a-zip.epub");
    fs.writeFileSync(file, "plain text");
    await expect(ZipEntryReader.open(file)).rejects.toThrow(/zip/i);
  });
});

describe("parseEpubStreamUrl", () => {
  const hash = "a".repeat(64);

  it("decodes the entry path", () => {
    expect(parseEpubStreamUrl(`lyceum-epub://${hash}/OEBPS/Text/chapitre%201.xhtml#frag`)).toEqual({
      fileHash: hash,
      entry: "OEBPS/Text/chapitre 1.xhtml",
    });
  });

  it("refuses traversal and malformed hashes", () => {
    expect(parseEpubStreamUrl(`lyceum-epub://${hash}/../secret`)).toBeNull();
    expect(parseEpubStreamUrl("lyceum-epub://not-a-hash/OEBPS/a.xhtml")).toBeNull();
  });
});
