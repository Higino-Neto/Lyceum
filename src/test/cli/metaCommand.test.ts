// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import { EXIT } from "../../cli/framework/exitCodes";
import { runProgram } from "../../cli/framework/run";
import { createProgram } from "../../cli/program";
import { readOpfMetadata } from "../../lib/lyceum/metadata/formats";
import { buildOpfDocument, opfCoverHref } from "../../lib/lyceum/metadata/opfDocument";
import { LEGACY_RATING_META, LEGACY_SERIES_META } from "../../lib/lyceum/metadata/interopKeys";
import { captureIO } from "./io";

const program = createProgram("0.0.0-test");
const signal = new AbortController().signal;
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function tempDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-cli-"));
  roots.push(root);
  return root;
}

// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function makeEpub(file: string) {
  const zip = new AdmZip();
  zip.addFile("mimetype", Buffer.from("application/epub+zip"));
  zip.addFile("META-INF/container.xml", Buffer.from(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`));
  zip.addFile("OEBPS/content.opf", Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
    <dc:title>Original</dc:title>
    <dc:creator id="c1">Jane Doe</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2020-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="c1x" href="c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  </manifest>
  <spine><itemref idref="c1x"/></spine>
</package>`));
  zip.addFile("OEBPS/c1.xhtml", Buffer.from(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body><h1><a id="one"/>Chapter one</h1><p>Text.</p><h1><a id="two"/>Chapter two</h1><p>More text.</p></body></html>`));
  zip.addFile("OEBPS/nav.xhtml", Buffer.from(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Nav</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml#one">Chapter one</a></li><li><a href="c1.xhtml#two">Chapter two</a></li></ol></nav></body></html>`));
  zip.writeZip(file);
}

function makeFb2(file: string) {
  fs.writeFileSync(file, `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre><author><first-name>Ana</first-name><last-name>Lima</last-name></author><book-title>Velho</book-title><lang>pt</lang></title-info>
<document-info><author><nickname>x</nickname></author><id>1</id><version>1</version></document-info></description>
<body><section><title><p>Um</p></title><p>Texto.</p></section></body></FictionBook>`);
}

async function run(...argv: string[]) {
  const io = captureIO();
  const code = await runProgram(program, argv, io, signal);
  return { code, out: io.out(), err: io.err() };
}

async function readJson(file: string) {
  const result = await run("meta", file, "--json");
  expect(result.code, result.err || result.out).toBe(EXIT.OK);
  return JSON.parse(result.out) as { metadata: Record<string, unknown>; hasCover: boolean | null; capabilities: { writableFields: string[] } };
}

const EDITS = [
  "--title", "Título novo", "--authors", "Ana Silva & Bob Jones", "--publisher", "Editora Ç", "--tags", "um,dois",
  "--pubdate", "2001-02-03", "--language", "pt", "--isbn", "9780141439761", "--comments", "Descrição",
];

describe("lyceum meta", () => {
  it("round-trips EPUB fields, series, rating, sort keys and extra identifiers", async () => {
    const file = path.join(tempDir(), "book.epub");
    makeEpub(file);
    const write = await run("meta", file, ...EDITS, "--series", "Saga", "--series-index", "2.5", "--rating", "4",
      "--author-sort", "Silva, Ana", "--title-sort", "Titulo novo", "--identifier", "google:G1", "-q");
    expect(write.code, write.err).toBe(EXIT.OK);
    const { metadata } = await readJson(file);
    expect(metadata).toMatchObject({
      title: "Título novo", author: "Ana Silva & Bob Jones", publisher: "Editora Ç", subject: "um, dois",
      publishDate: "2001-02-03", language: "pt", isbn: "9780141439761", description: "Descrição",
      series: "Saga", seriesIndex: "2.5", rating: 8, authorSort: "Silva, Ana", titleSort: "Titulo novo",
      schemeIdentifiers: { google: "G1" },
    });
    const opf = new AdmZip(file).getEntries().find((entry) => entry.entryName === "OEBPS/content.opf")!.getData().toString("utf8");
    expect(opf).toContain(`name="${LEGACY_SERIES_META}"`);
    expect(opf).toContain(`name="${LEGACY_RATING_META}" content="8"`);
    expect(opf).toContain(`<meta refines="#c1" property="file-as">Silva, Ana</meta>`);
    expect(opf).toContain("urn:uuid:11111111-2222-3333-4444-555555555555");

    // Clearing with an empty value.
    expect((await run("meta", file, "--publisher", "", "-q")).code).toBe(EXIT.OK);
    expect((await readJson(file)).metadata.publisher).toBeUndefined();
  });

  it("embeds and extracts covers and exports/imports OPF", async () => {
    const dir = tempDir();
    const file = path.join(dir, "book.epub");
    makeEpub(file);
    fs.writeFileSync(path.join(dir, "cover.png"), PNG);
    expect((await run("meta", file, "--cover", path.join(dir, "cover.png"), "-q")).code).toBe(EXIT.OK);
    expect((await readJson(file)).hasCover).toBe(true);
    const out = path.join(dir, "out.png");
    expect((await run("meta", file, "--get-cover", out, "-q")).code).toBe(EXIT.OK);
    expect(fs.readFileSync(out).subarray(1, 4).toString()).toBe("PNG");

    const opfPath = path.join(dir, "export.opf");
    expect((await run("meta", file, "--title", "Exported", "--to-opf", opfPath, "-q")).code).toBe(EXIT.OK);
    const opf = fs.readFileSync(opfPath, "utf8");
    expect(readOpfMetadata(opf).title).toBe("Exported");
    expect(fs.existsSync(path.join(dir, opfCoverHref(opf)!))).toBe(true);

    const target = path.join(dir, "other.epub");
    makeEpub(target);
    expect((await run("meta", target, "--from-opf", opfPath, "--publisher", "Flag wins", "-q")).code).toBe(EXIT.OK);
    const imported = await readJson(target);
    expect(imported.metadata).toMatchObject({ title: "Exported", publisher: "Flag wins" });
    expect(imported.metadata.identifier).not.toMatch(/^[0-9a-f]{8}-/);
    expect(imported.hasCover).toBe(true);
  });

  it("round-trips PDF metadata, including XMP-only fields", async () => {
    const file = path.join(tempDir(), "doc.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage();
    fs.writeFileSync(file, await pdf.save());
    expect((await run("meta", file, ...EDITS, "--series", "S", "--series-index", "3", "-q")).code).toBe(EXIT.OK);
    expect((await readJson(file)).metadata).toMatchObject({
      title: "Título novo", author: "Ana Silva & Bob Jones", publisher: "Editora Ç", isbn: "9780141439761", series: "S", seriesIndex: "3",
    });
    expect((await run("meta", file, "--title", "", "-q")).code).toBe(EXIT.OK);
    expect((await readJson(file)).metadata.title).toBeUndefined();
  });

  it("round-trips FB2 metadata and covers", async () => {
    const dir = tempDir();
    const file = path.join(dir, "book.fb2");
    makeFb2(file);
    fs.writeFileSync(path.join(dir, "c.png"), PNG);
    const result = await run("meta", file, ...EDITS, "--series", "Ciclo", "--series-index", "4", "--cover", path.join(dir, "c.png"), "-q");
    expect(result.code, result.err).toBe(EXIT.OK);
    const read = await readJson(file);
    expect(read.metadata).toMatchObject({ title: "Título novo", author: "Ana Silva & Bob Jones", publisher: "Editora Ç", series: "Ciclo", seriesIndex: "4", isbn: "9780141439761" });
    expect(read.hasCover).toBe(true);
  });

  it("warns about fields a format cannot store and fails cleanly for unsupported formats", async () => {
    const dir = tempDir();
    const txt = path.join(dir, "a.txt");
    fs.writeFileSync(txt, "hello");
    expect((await run("meta", txt)).code).toBe(EXIT.UNSUPPORTED);
    expect((await run("meta", path.join(dir, "missing.epub"))).code).toBe(EXIT.INPUT);
    const pdfFile = path.join(dir, "x.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage();
    fs.writeFileSync(pdfFile, await pdf.save());
    expect((await run("meta", pdfFile, "--cover", txt)).code).toBe(EXIT.UNSUPPORTED);
  });
});

describe("lyceum convert", () => {
  it("converts with metadata overrides that land in EPUB and AZW3 output", async () => {
    const dir = tempDir();
    const source = path.join(dir, "book.epub");
    makeEpub(source);
    for (const target of ["out.epub", "out.azw3"]) {
      const output = path.join(dir, target);
      const result = await run("convert", source, output, "--title", "Convertido", "--authors", "Zé Autor", "--publisher", "P", "--series", "Saga", "--series-index", "2", "--json");
      expect(result.code, result.out + result.err).toBe(EXIT.OK);
      const report = JSON.parse(result.out);
      expect(report).toMatchObject({ ok: true, route: "pipeline", targetFormat: target.slice(4) });
      const { metadata } = await readJson(output);
      expect(metadata).toMatchObject({ title: "Convertido", author: "Zé Autor", publisher: "P" });
      if (target.endsWith(".epub")) {
        expect(metadata).toMatchObject({ series: "Saga", seriesIndex: "2" });
        const opfEntry = new AdmZip(output).getEntries().find((entry) => entry.entryName.endsWith(".opf"))!;
        const opf = opfEntry.getData().toString("utf8");
        expect(opf).toContain(`name="${LEGACY_SERIES_META}" content="Saga"`);
        expect(opf).toContain(`property="belongs-to-collection"`);
        expect(opf).not.toMatch(/property="[a-z]+:series"/);
      }
      expect(fs.readdirSync(dir).some((name) => name.includes(".partial-"))).toBe(false);
    }
  }, 60_000);

  it("writes an HTML table of contents when asked, and honours --no-clobber", async () => {
    const dir = tempDir();
    const source = path.join(dir, "book.epub");
    makeEpub(source);
    const output = path.join(dir, "book.html");
    expect((await run("convert", source, output, "--html-include-toc", "-q")).code).toBe(EXIT.OK);
    const html = fs.readFileSync(output, "utf8");
    expect(html).toContain(`role="doc-toc"`);
    expect(html).toContain("Chapter two");
    expect((await run("convert", source, output, "--no-clobber", "-q")).code).toBe(EXIT.OUTPUT);
  }, 60_000);

  it("saves and loads recipes", async () => {
    const dir = tempDir();
    const source = path.join(dir, "book.epub");
    makeEpub(source);
    const recipe = path.join(dir, "r.json");
    expect((await run("convert", source, path.join(dir, "a.txt"), "--txt-line-ending", "lf", "--save-recipe", recipe, "-q")).code).toBe(EXIT.OK);
    expect(JSON.parse(fs.readFileSync(recipe, "utf8")).options.txtLineEnding).toBe("lf");
    expect((await run("convert", source, path.join(dir, "b.txt"), "--recipe", recipe, "-q")).code).toBe(EXIT.OK);
    expect(fs.readFileSync(path.join(dir, "b.txt"), "utf8")).not.toContain("\r\n");
    const inline = await run("convert", source, path.join(dir, "d.txt"), "--recipe", recipe, "--options-json", `{"txtLineEnding":"crlf","pdfFontSizePt":9}`, "--json");
    expect(inline.code).toBe(EXIT.OK);
    expect(JSON.parse(inline.out).options).toMatchObject({ txtLineEnding: "crlf", pdfFontSizePt: 9 });
    expect((await run("convert", source, path.join(dir, "e.txt"), "--options-json", "[1]")).code).toBe(EXIT.USAGE);
    fs.writeFileSync(recipe, JSON.stringify({ options: { nope: 1 } }));
    expect((await run("convert", source, path.join(dir, "c.txt"), "--recipe", recipe)).code).toBe(EXIT.USAGE);
  }, 60_000);
});

describe("OPF document", () => {
  it("builds an OPF 2.0 package that reads back", () => {
    const opf = buildOpfDocument({ title: "T", author: "A & B", series: "S", seriesIndex: "2", rating: 6, isbn: "9780141439761" }, { uuid: "u-1", coverHref: "c.jpg", coverMediaType: "image/jpeg" });
    expect(readOpfMetadata(opf)).toMatchObject({ title: "T", author: "A & B", series: "S", seriesIndex: "2", rating: 6, isbn: "9780141439761" });
    expect(opfCoverHref(opf)).toBe("c.jpg");
  });
});
