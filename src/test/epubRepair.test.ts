// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { afterEach, describe, expect, it } from "vitest";
import { convertViaLyceum } from "../lib/lyceum";
import { validateEpubBuffer } from "../lib/lyceum/epub/epubValidator";
import { collectIds, documentNeedsRepair, repairContentDocument, repairStylesheet } from "../lib/lyceum/epub/repair";
import { contentDocumentProperties } from "../lib/lyceum/exporters/epubExporter";
import { sanitizeHtmlDocument } from "../lib/lyceum/epub/htmlSanitizer";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function tempDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-repair-"));
  roots.push(root);
  return root;
}

const page = (body: string, head = "<title>T</title>") =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head>${head}</head><body>${body}</body></html>`;

describe("content document repairs", () => {
  const targets = () => ({
    files: new Set(["oebps/a.xhtml", "oebps/b.xhtml", "oebps/img/ok.png"]),
    idsByFile: new Map([["oebps/a.xhtml", new Set(["x"])], ["oebps/b.xhtml", new Set(["present"])]]),
  });

  it("unwraps links to missing files, retargets missing anchors and renames duplicate ids", () => {
    const markup = page(`<p id="x">One <a href="missing.xhtml">gone</a> <a href="b.xhtml#nope">two</a> <a href="#absent">three</a> <a id="keep" href="missing.xhtml#y">kept</a></p><p id="x">dup</p><img src="img/missing.png" alt="Figure 1"/><img src="img/none.png"/><img src="img/ok.png"/>`);
    expect(documentNeedsRepair(markup, "OEBPS/a.xhtml", targets())).toBe(true);
    const { markup: out, warnings } = repairContentDocument(markup, "OEBPS/a.xhtml", targets());
    expect(out).toContain("One gone");
    expect(out).toContain(`<a href="b.xhtml">two</a>`);
    expect(out).toContain(" three ");
    expect(out).toMatch(/<a id="keep">kept<\/a>/);
    expect(out).toContain(`<p id="x-2">dup</p>`);
    expect(out).toContain("Figure 1");
    expect(out).not.toContain("img/none.png");
    expect(out).toContain("img/ok.png");
    expect(warnings.join("\n")).toMatch(/duplicate id renamed/);
    expect(collectIds(out)).toEqual(new Set(["x", "keep", "x-2"]));
  });

  it("leaves clean documents untouched", () => {
    const markup = page(`<p id="x"><a href="b.xhtml#present">ok</a> <img src="img/ok.png"/> <a href="https://example.org/">web</a></p>`);
    expect(documentNeedsRepair(markup, "OEBPS/a.xhtml", targets())).toBe(false);
  });

  it("drops CSS pointing at missing fonts and images", () => {
    const css = `@font-face { font-family: Gone; src: url(../fonts/gone.otf); }\n@font-face { font-family: Ok; src: url(../fonts/ok.otf); }\nbody { background: url(../img/gone.png); color: black; }`;
    const files = new Set(["oebps/fonts/ok.otf"]);
    const { css: out, warnings } = repairStylesheet(css, "OEBPS/css/a.css", files);
    expect(out).not.toContain("gone.otf");
    expect(out).toContain("ok.otf");
    expect(out).not.toContain("gone.png");
    expect(out).toContain("color: black");
    expect(warnings).toHaveLength(2);
  });

  it("computes EPUB 3 manifest properties from content", () => {
    expect(contentDocumentProperties(page(`<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>`))).toBe("svg");
    expect(contentDocumentProperties(page(`<math xmlns="http://www.w3.org/1998/Math/MathML"/>`), "scripted")).toBe("mathml");
    expect(contentDocumentProperties(page(`<img src="https://example.org/a.png"/>`))).toBe("remote-resources");
    expect(contentDocumentProperties(page("<p/>"))).toBeUndefined();
  });
});

function brokenEpub(file: string) {
  const zip = new AdmZip();
  zip.addFile("mimetype", Buffer.from("application/epub+zip"));
  zip.addFile("META-INF/container.xml", Buffer.from(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`));
  zip.addFile("OEBPS/content.opf", Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="id">urn:uuid:12345678-1234-1234-1234-123456789abc</dc:identifier>
    <dc:title>Broken Book</dc:title><dc:language>en</dc:language>
    <meta name="Sigil version" content="0.9"/><meta name="myvendor:thing" content="v"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ghost" href="ghost.xhtml" media-type="application/xhtml+xml"/>
    <item id="gone-img" href="images/gone.jpg" media-type="image/jpeg"/>
    <item id="mislabelled" href="images/pic.jpg" media-type="image/jpeg"/>
  </manifest>
  <spine toc="ncx"><itemref idref="cover-page" linear="no"/><itemref idref="c1"/><itemref idref="ghost"/><itemref idref="c2"/><itemref idref="nonexistent"/></spine>
</package>`));
  zip.addFile("OEBPS/toc.ncx", Buffer.from(`<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>Broken</text></docTitle><navMap><navPoint id="n1" playOrder="1"><navLabel><text>One</text></navLabel><content src="c1.xhtml#start"/></navPoint><navPoint id="n2" playOrder="2"><navLabel><text>Two</text></navLabel><content src="c2.xhtml#nowhere"/></navPoint></navMap></ncx>`));
  zip.addFile("OEBPS/style.css", Buffer.from(`@font-face { font-family: X; src: url(fonts/missing.ttf); } p { margin: 0; background-image: url(images/missing.png); }`));
  const words = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");
  zip.addFile("OEBPS/c1.xhtml", Buffer.from(page(`<h1 id="start">One</h1><p id="p">${words} <a href="missing.xhtml#nowhere">broken</a> <a href="c2.xhtml#nope">anchor</a></p><p id="p">dup</p><img src="images/gone.jpg" alt=""/><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5"/></svg>`, `<title>One</title><link rel="stylesheet" href="style.css"/><link rel="stylesheet" href="missing.css"/>`)));
  zip.addFile("OEBPS/cover.xhtml", Buffer.from(page(`<div><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5"/></svg></div>`, "<title>Cover</title>")));
  zip.addFile("OEBPS/c2.xhtml", Buffer.from(page(`<h1>Two</h1><p>${words}</p><img src="images/pic.jpg" alt="pic"/>`)));
  // A PNG declared as JPEG.
  zip.addFile("OEBPS/images/pic.jpg", Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fe0dd8a5b10000000049454e44ae426082", "hex"));
  zip.writeZip(file);
}

describe("XHTML 1.1 markup rewritten for EPUB 3", () => {
  it("moves presentational attributes to CSS and drops invalid metas", () => {
    const { xhtml } = sanitizeHtmlDocument(page(`<table cellpadding="2" cellspacing="0" width="80%"><tr valign="top"><td width="50" align="center">a</td></tr></table><img src="a.png" height="40%" width="120px" alt=""/><p align="right">b</p>`, `<title>T</title><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"/><link href="s.css" rel="stylesheet" type="text/css" charset="UTF-8"/>`), "T");
    expect(xhtml).not.toMatch(/cellpadding|cellspacing|valign|align=|http-equiv|charset=/);
    expect(xhtml).toContain(`style="border-spacing: 0px; width: 80%;"`);
    expect(xhtml).toContain(`style="vertical-align: top;"`);
    expect(xhtml).toContain(`style="width: 50px; text-align: center;"`);
    expect(xhtml).toMatch(/<img src="a.png" alt="" width="120" style="height: 40%;"/);
    expect(xhtml).toContain(`<p style="text-align: right;">b</p>`);
  });
});

describe("EPUB to EPUB on a damaged book", () => {
  it("repairs and reports instead of aborting, and the output validates", async () => {
    const dir = tempDir();
    const source = path.join(dir, "broken.epub");
    const output = path.join(dir, "out.epub");
    brokenEpub(source);
    const result = await convertViaLyceum({ sourcePath: source, sourceFormat: "epub", targetFormat: "epub", outputPath: output, packageRoot: path.join(dir, "pkg") });
    const warnings = [...result.importReport.warnings, ...result.exportReport.warnings].join("\n");
    expect(warnings).toMatch(/Repaired .*c1\.xhtml/);
    expect(warnings).not.toMatch(/TEXT LOSS/);
    const validation = await validateEpubBuffer(fs.readFileSync(output));
    expect(validation.valid).toBe(true);
    expect(validation.repairable).toEqual([]);
    const zip = new AdmZip(output);
    const opf = zip.getEntries().find((entry) => entry.entryName.endsWith(".opf"))!.getData().toString("utf8");
    expect(opf).not.toMatch(/<meta property="(?:Sigil version|myvendor:thing)"/);
    expect(opf).toMatch(/<meta name="myvendor:thing" content="v"/);
    expect(opf).toMatch(/<item id="[^"]+" href="[^"]*c1\.xhtml" media-type="application\/xhtml\+xml" properties="svg"/);
    expect(opf).toMatch(/<spine toc="/);
    expect(opf).toMatch(/href="[^"]*pic\.jpg" media-type="image\/png"/);
    expect(opf.match(/<dc:date/g)?.length ?? 0).toBeLessThanOrEqual(1);
    // The NCX is regenerated: identifier of the OPF, only existing targets.
    const ncx = zip.getEntries().find((entry) => entry.entryName.endsWith(".ncx"))!.getData().toString("utf8");
    expect(ncx).toContain(`content="urn:uuid:12345678-1234-1234-1234-123456789abc"`);
    expect(ncx).not.toMatch(/nowhere|ghost/);
    const ncxIds = [...ncx.matchAll(/navPoint id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ncxIds).size).toBe(ncxIds.length);
    // Non-linear documents stay reachable through the landmarks nav.
    expect(opf).toMatch(/linear="no"/);
    const nav = zip.getEntries().find((entry) => entry.entryName.endsWith("toc.xhtml"))!.getData().toString("utf8");
    expect(nav).toMatch(/epub:type="landmarks"[\s\S]*epub:type="cover" href="[^"]*cover\.xhtml"/);
  }, 30000);
});
