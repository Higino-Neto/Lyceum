// @vitest-environment jsdom
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { docxFileToEpub, isDocxFile } from "../../mobile/docxToEpub";
import { buildDocx, heading, HEADING_STYLES, inlineImage, p, TINY_PNG } from "../helpers/docxBuilder";

// jsdom's Blob has no arrayBuffer(); every WebView the app runs in does.
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

describe("DOCX → EPUB in the browser (phone import)", () => {
  it("builds a valid EPUB with chapters, navigation, images and notes", async () => {
    const bytes = await buildDocx({
      styles: HEADING_STYLES,
      body: `${heading(1, "Capítulo Um")}${p("Texto com nota")}<w:p><w:r><w:footnoteReference w:id="1"/></w:r></w:p><w:p>${inlineImage("rImg", 914400, 914400, "Figura")}</w:p>${heading(1, "Capítulo Dois")}${p("Fim &amp; ponto")}`,
      footnotes: `<w:footnote w:id="1"><w:p><w:r><w:t>Uma nota.</w:t></w:r></w:p></w:footnote>`,
      rels: [{ id: "rImg", type: "image", target: "media/image1.png" }],
      parts: { "word/media/image1.png": TINY_PNG },
      core: { title: "Relatório anual", creator: "Fulana", language: "pt-BR" },
    });
    const file = new File([bytes as Uint8Array<ArrayBuffer>], "Relatório.docx");
    expect(isDocxFile(file)).toBe(true);
    const epub = await docxFileToEpub(file);
    expect(epub.name).toBe("Relatório.epub");
    const zip = await JSZip.loadAsync(await epub.arrayBuffer());
    expect(await zip.file("mimetype")!.async("string")).toBe("application/epub+zip");
    const opf = await zip.file("OEBPS/content.opf")!.async("string");
    expect(opf).toContain("<dc:title>Relatório anual</dc:title>");
    expect(opf).toContain("<dc:creator>Fulana</dc:creator>");
    const nav = await zip.file("OEBPS/nav.xhtml")!.async("string");
    expect(nav).toContain("Capítulo Um");
    expect(nav).toContain("Capítulo Dois");
    const chapters = Object.keys(zip.files).filter((name) => /text\/chapter-\d+\.xhtml$/.test(name)).sort();
    expect(chapters).toHaveLength(2);
    for (const name of [...chapters, "OEBPS/nav.xhtml", "OEBPS/content.opf"]) {
      const xml = await zip.file(name)!.async("string");
      const parsed = new DOMParser().parseFromString(xml, "application/xml");
      expect(parsed.getElementsByTagName("parsererror"), name).toHaveLength(0);
    }
    const first = await zip.file(chapters[0]!)!.async("string");
    expect(first).toContain('alt="Figura"');
    expect(first).toContain("Uma nota.");
    expect(Object.keys(zip.files).some((name) => name.startsWith("OEBPS/images/"))).toBe(true);
    expect(Object.keys(zip.files)).toContain("OEBPS/styles/docx.css");
  });
});
