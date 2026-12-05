// @vitest-environment node
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { convertDocx, createXmlParser, readDocxMetadata, writeDocxCoreMetadata, DocxCorruptError } from "../../lib/lyceum/docx";
import { convertMetafile, convertTiff } from "../../lib/lyceum/docx/metafile";
import { formatNumber } from "../../lib/lyceum/docx/numbering";
import { buildDocx, HEADING_STYLES, heading, inlineImage, p, TINY_PNG } from "../helpers/docxBuilder";

const window = new JSDOM("").window;
const parseXml = createXmlParser(window.DOMParser as unknown as { new (): DOMParser });

async function convert(fixture: Parameters<typeof buildDocx>[0]) {
  return convertDocx(await buildDocx(fixture), { parseXml });
}

function allHtml(result: Awaited<ReturnType<typeof convert>>) {
  return result.chapters.map((chapter) => chapter.html).join("\n");
}

function css(result: Awaited<ReturnType<typeof convert>>) {
  const resource = result.resources.find((item) => item.href.endsWith(".css"));
  return resource ? new TextDecoder().decode(resource.data) : "";
}

/** The declarations of the generated class a fragment of HTML carries. */
function declarationsFor(result: Awaited<ReturnType<typeof convert>>, html: string, pattern: RegExp) {
  const match = pattern.exec(html);
  if (!match) return "";
  const classes = (/class="([^"]+)"/.exec(match[0])?.[1] ?? "").split(/\s+/);
  const sheet = css(result);
  return classes.map((name) => new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`).exec(sheet)?.[1] ?? "").join(";");
}

describe("DOCX engine: structure", () => {
  it("splits chapters on the repeating heading level and builds a nested TOC", async () => {
    const result = await convert({
      styles: HEADING_STYLES,
      body: [heading(1, "Parte Um"), p("texto"), heading(2, "Seção A"), p("a"), heading(1, "Parte Dois"), p("b"), heading(2, "Seção B")].join(""),
    });
    expect(result.chapters.map((chapter) => chapter.title)).toEqual(["Parte Um", "Parte Dois"]);
    expect(result.toc.map((entry) => [entry.title, entry.level, entry.chapterIndex])).toEqual([["Parte Um", 1, 0], ["Seção A", 2, 0], ["Parte Dois", 1, 1], ["Seção B", 2, 1]]);
    expect(result.chapters[0]!.html).toMatch(/<h1[^>]*id="h-parte-um"[^>]*>Parte Um<\/h1>/);
    expect(result.chapters[0]!.html).toMatch(/<h2[^>]*>Seção A<\/h2>/);
  });

  it("promotes bold short paragraphs to headings when the document has no heading styles", async () => {
    const body = ["CAPÍTULO 1", "CAPÍTULO 2", "CAPÍTULO 3"].map((title) => `${p(title, '<w:jc w:val="center"/>', "<w:b/><w:sz w:val=\"32\"/>")}${p("Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(20))}`).join("");
    const result = await convert({ body });
    expect(result.chapters.map((chapter) => chapter.title)).toEqual(["CAPÍTULO 1", "CAPÍTULO 2", "CAPÍTULO 3"]);
    expect(result.stats.pseudoHeadings).toBe(3);
  });

  it("finds the main part through _rels/.rels", async () => {
    const result = await convert({ mainPath: "content/main.xml", body: p("Olá") });
    expect(allHtml(result)).toContain("Olá");
  });

  it("rejects archives without a document part", async () => {
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    zip.file("hello.txt", "x");
    await expect(convertDocx(await zip.generateAsync({ type: "uint8array" }), { parseXml })).rejects.toBeInstanceOf(DocxCorruptError);
    await expect(convertDocx(new Uint8Array([1, 2, 3]), { parseXml })).rejects.toBeInstanceOf(DocxCorruptError);
  });
});

describe("DOCX engine: text formatting", () => {
  it("maps run properties to semantic tags and CSS", async () => {
    const result = await convert({
      body: `<w:p>
        <w:r><w:rPr><w:b/></w:rPr><w:t>negrito</w:t></w:r>
        <w:r><w:rPr><w:i/></w:rPr><w:t>itálico</w:t></w:r>
        <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>sublinhado</w:t></w:r>
        <w:r><w:rPr><w:strike/></w:rPr><w:t>riscado</w:t></w:r>
        <w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r>
        <w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>vermelho</w:t></w:r>
        <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>marcado</w:t></w:r>
        <w:r><w:rPr><w:smallCaps/></w:rPr><w:t>versalete</w:t></w:r>
        <w:r><w:rPr><w:vanish/></w:rPr><w:t>oculto</w:t></w:r>
      </w:p>`,
    });
    const html = allHtml(result);
    expect(html).toContain("<strong>negrito</strong>");
    expect(html).toContain("<em>itálico</em>");
    expect(html).toContain("<u>sublinhado</u>");
    expect(html).toContain("<s>riscado</s>");
    expect(html).toContain("<sup>2</sup>");
    expect(html).not.toContain("oculto");
    expect(declarationsFor(result, html, /<span[^>]*>vermelho/)).toMatch(/color:#FF0000/i);
    expect(declarationsFor(result, html, /<span[^>]*>marcado/)).toMatch(/background(-color)?:#FFFF00/i);
    expect(declarationsFor(result, html, /<span[^>]*>versalete/)).toContain("font-variant:small-caps");
  });

  it("resolves style inheritance, toggles and docDefaults", async () => {
    const result = await convert({
      styles: `<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
        <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
        <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
        <w:style w:type="character" w:styleId="Emph"><w:name w:val="Emph"/><w:rPr><w:i/></w:rPr></w:style>`,
      body: `<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>citação </w:t></w:r><w:r><w:rPr><w:rStyle w:val="Emph"/></w:rPr><w:t>reta</w:t></w:r></w:p>`,
    });
    const html = allHtml(result);
    const paragraph = declarationsFor(result, html, /<p[^>]*>/);
    expect(paragraph).toContain("text-align:center");
    expect(paragraph).toMatch(/margin-left:/);
    expect(paragraph).toContain("font-style:italic");
    // Italic paragraph style XOR italic character style = upright.
    expect(declarationsFor(result, html, /<span[^>]*>reta/)).toContain("font-style:normal");
    expect(css(result)).toMatch(/font-size:12pt/);
  });

  it("keeps tabs, line breaks, page breaks, soft hyphens and symbol fonts", async () => {
    const result = await convert({
      body: `<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:softHyphen/><w:t>d</w:t><w:noBreakHyphen/><w:t>e</w:t></w:r>
      <w:r><w:sym w:font="Wingdings" w:char="F0FC"/></w:r></w:p>
      <w:p><w:r><w:br w:type="page"/><w:t>depois</w:t></w:r></w:p>`,
    });
    const html = allHtml(result);
    expect(html).toMatch(/a\t?<span class="docx-tab[^"]*"[^>]*>|a\tb/);
    expect(html).toContain("<br />");
    expect(html).toContain("c­d");
    expect(html).toContain("d‑e");
    expect(html).toMatch(/[✓✔]/);
    expect(html.match(/docx-page-break/g)?.length).toBe(1);
    expect(html).not.toMatch(/<p>\s*<\/p>/);
  });

  it("drops deleted revisions and keeps insertions", async () => {
    const result = await convert({
      body: `<w:p><w:ins w:id="1" w:author="a"><w:r><w:t>novo </w:t></w:r></w:ins><w:del w:id="2" w:author="a"><w:r><w:delText>velho</w:delText></w:r></w:del><w:r><w:t>texto</w:t></w:r></w:p>`,
    });
    const html = allHtml(result);
    expect(html).toContain("novo texto");
    expect(html).not.toContain("velho");
  });
});

describe("DOCX engine: lists", () => {
  const numbering = `
    <w:abstractNum w:abstractNumId="0">
      <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
      <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2)"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
    </w:abstractNum>
    <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="\uF0B7"/><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr></w:lvl></w:abstractNum>
    <w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="4"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1 -"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
    <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
    <w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>
    <w:num w:numId="4"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="10"/></w:lvlOverride></w:num>`;
  const item = (numId: number, level: number, text: string) => p(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`);

  it("numbers multilevel lists, restarts sublevels and honours start overrides", async () => {
    const result = await convert({
      numbering,
      body: [item(1, 0, "um"), item(1, 1, "sub"), item(1, 1, "sub2"), item(1, 0, "dois"), item(1, 1, "sub3"), item(2, 0, "bala"), item(3, 0, "romano"), item(4, 0, "dez")].join(""),
    });
    const markers = [...allHtml(result).matchAll(/<span class="docx-marker[^"]*"[^>]*>([^<]*)<\/span>/g)].map((match) => match[1]!.trim());
    expect(markers).toEqual(["1.", "1.a)", "1.b)", "2.", "2.a)", "•", "IV -", "10."]);
  });

  it("formats every common number format", () => {
    expect(formatNumber(4, "lowerRoman")).toBe("iv");
    expect(formatNumber(1994, "upperRoman")).toBe("MCMXCIV");
    expect(formatNumber(28, "lowerLetter")).toBe("bb");
    expect(formatNumber(3, "decimalZero")).toBe("03");
    expect(formatNumber(2, "ordinal")).toBe("2nd");
    expect(formatNumber(2, "ordinal", "pt-BR")).toBe("2º");
    expect(formatNumber(5, "decimalEnclosedCircle")).toBe("⑤");
    expect(formatNumber(3, "cardinalText", "pt-BR")).toBe("Três");
    expect(formatNumber(23, "cardinalText", "pt-BR")).toBe("Vinte e três");
    expect(formatNumber(1, "ordinalText", "pt-BR")).toBe("Primeiro");
    expect(formatNumber(21, "cardinalText", "en")).toBe("Twenty-one");
    expect(formatNumber(71, "cardinalText", "fr")).toBe("Soixante-et-onze");
    expect(formatNumber(21, "cardinalText", "de")).toBe("Einundzwanzig");
  });
});

describe("DOCX engine: tables", () => {
  it("renders merges, header rows, widths and borders", async () => {
    const cell = (text: string, tcPr = "") => `<w:tc><w:tcPr>${tcPr}</w:tcPr>${p(text)}</w:tc>`;
    const result = await convert({
      body: `<w:tbl>
        <w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="8" w:color="000000"/><w:insideH w:val="single" w:sz="4" w:color="999999"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>
        <w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("H1", '<w:gridSpan w:val="2"/>')}${cell("H3")}</w:tr>
        <w:tr>${cell("A", '<w:vMerge w:val="restart"/>')}${cell("B", '<w:shd w:val="clear" w:fill="FFFF00"/>')}${cell("C")}</w:tr>
        <w:tr>${cell("", "<w:vMerge/>")}${cell("E")}${cell("F")}</w:tr>
      </w:tbl>`,
    });
    const html = allHtml(result);
    expect(html).toContain("<thead>");
    expect(html).toMatch(/<th[^>]*colspan="2"[^>]*>/);
    expect(html).toMatch(/<td[^>]*rowspan="2"[^>]*>/);
    expect(html.match(/<td/g)?.length).toBe(5);
    expect(declarationsFor(result, html, /<td[^>]*>(?:(?!<\/td>).)*B/s)).toMatch(/background(-color)?:#FFFF00/i);
    expect(css(result)).toMatch(/border-top:[^;]*solid/);
  });
});

describe("DOCX engine: notes, fields and links", () => {
  it("renders footnotes per chapter, endnotes in a final chapter and keeps backlinks", async () => {
    const result = await convert({
      styles: HEADING_STYLES,
      footnotes: `<w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote><w:footnote w:id="1"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t>Nota de rodapé.</w:t></w:r></w:p></w:footnote>`,
      endnotes: `<w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t>Nota final.</w:t></w:r></w:p></w:endnote>`,
      body: `${heading(1, "Um")}<w:p><w:r><w:t>texto</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:endnoteReference w:id="1"/></w:r></w:p>${heading(1, "Dois")}${p("x")}`,
    });
    const first = result.chapters[0]!.html;
    expect(first).toMatch(/<aside[^>]*epub:type="footnote"[^>]*>[\s\S]*Nota de rodapé\./);
    expect(first).toMatch(/epub:type="noteref"/);
    const last = result.chapters[result.chapters.length - 1]!;
    expect(last.html).toContain("Nota final.");
    expect(result.stats.footnotes).toBe(1);
    expect(result.stats.endnotes).toBe(1);
  });

  it("turns HYPERLINK fields, bookmarks and internal anchors into links", async () => {
    const result = await convert({
      rels: [{ id: "rIdL", type: "hyperlink", target: "https://exemplo.org/", external: true }],
      body: `<w:p><w:hyperlink r:id="rIdL"><w:r><w:t>externo</w:t></w:r></w:hyperlink></w:p>
        <w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "https://campo.org" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>campo</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
        <w:p><w:hyperlink w:anchor="alvo"><w:r><w:t>interno</w:t></w:r></w:hyperlink></w:p>
        <w:p><w:bookmarkStart w:id="0" w:name="alvo"/><w:r><w:t>destino</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>
        <w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGEREF alvo \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
    });
    const html = allHtml(result);
    expect(html).toMatch(/<a[^>]*href="https:\/\/exemplo\.org\/"[^>]*>externo<\/a>/);
    expect(html).toMatch(/<a[^>]*href="https:\/\/campo\.org"[^>]*>campo<\/a>/);
    const anchor = /href="#([^"]+)"[^>]*>interno/.exec(html)?.[1];
    expect(anchor).toBeTruthy();
    expect(html).toContain(`id="${anchor}"`);
    // Page numbers of a reflowable book are meaningless.
    expect(html).not.toMatch(/>7</);
  });
});

describe("DOCX engine: images and drawings", () => {
  it("embeds pictures with their size and alt text", async () => {
    const result = await convert({
      rels: [{ id: "rIdImg", type: "image", target: "media/image1.png" }],
      parts: { "word/media/image1.png": TINY_PNG },
      body: `<w:p>${inlineImage("rIdImg", 1905000, 952500, "Um gráfico")}</w:p>`,
    });
    const html = allHtml(result);
    expect(html).toMatch(/<img[^>]*alt="Um gráfico"/);
    expect(result.resources.some((resource) => resource.mediaType === "image/png")).toBe(true);
    expect(result.stats.images).toBe(1);
    const img = declarationsFor(result, html, /<img[^>]*>/);
    expect(img).toMatch(/width:/);
  });

  it("draws charts from their cached values", async () => {
    const chart = `<?xml version="1.0"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>
      <c:title><c:tx><c:rich><a:p><a:r><a:t>Vendas</a:t></a:r></a:p></c:rich></c:tx></c:title>
      <c:plotArea><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>
        <c:ser><c:idx val="0"/><c:tx><c:strRef><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>2025</c:v></c:pt></c:strCache></c:strRef></c:tx>
          <c:cat><c:strRef><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>Jan</c:v></c:pt><c:pt idx="1"><c:v>Fev</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>
      </c:barChart><c:catAx/><c:valAx><c:majorGridlines/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/></c:legend></c:chart></c:chartSpace>`;
    const result = await convert({
      rels: [{ id: "rIdC", type: "chart", target: "charts/chart1.xml" }],
      parts: { "word/charts/chart1.xml": chart },
      body: `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="5486400" cy="3200400"/><wp:docPr id="2" name="Chart"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdC"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    });
    const html = allHtml(result);
    expect(result.stats.charts).toBe(1);
    expect(html).toMatch(/<svg[^>]*class="docx-svg/);
    expect(html).toContain(">Vendas<");
    expect(html).toContain(">Jan<");
    expect(html.match(/<rect[^>]*fill="#4472C4"/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("draws shapes with text and groups", async () => {
    const shape = (prst: string, text: string) => `<wps:wsp><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="${prst}"/><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></wps:spPr><wps:txbx><w:txbxContent>${p(text)}</w:txbxContent></wps:txbx><wps:bodyPr anchor="ctr"/></wps:wsp>`;
    const result = await convert({
      body: `<w:p><w:r><w:drawing><wp:anchor behindDoc="0"><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="1270000" cy="635000"/><wp:wrapTopAndBottom/><wp:docPr id="3" name="Decision"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">${shape("flowChartDecision", "Sim?")}</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`,
    });
    const html = allHtml(result);
    expect(result.stats.shapes).toBe(1);
    expect(html).toMatch(/<path d="M50 0L100 25L50 50L0 25Z"|<path d="M[^"]+" fill="#00FF00"/);
    expect(html).toContain(">Sim?</tspan>");
  });

  it("converts EMF and WMF pictures to SVG", () => {
    // Minimal EMF: header, a red rectangle, EOF.
    const records: number[][] = [];
    const header = new DataView(new ArrayBuffer(108));
    header.setUint32(0, 1, true);
    header.setUint32(4, 108, true);
    [0, 0, 99, 49].forEach((value, index) => header.setInt32(8 + index * 4, value, true));
    [0, 0, 2646, 1323].forEach((value, index) => header.setInt32(24 + index * 4, value, true));
    header.setUint32(40, 0x464d4520, true);
    records.push([...new Uint8Array(header.buffer)]);
    const record = (type: number, values: number[]) => {
      const view = new DataView(new ArrayBuffer(8 + values.length * 4));
      view.setUint32(0, type, true);
      view.setUint32(4, 8 + values.length * 4, true);
      values.forEach((value, index) => view.setInt32(8 + index * 4, value, true));
      records.push([...new Uint8Array(view.buffer)]);
    };
    record(39, [1, 0, 0x0000ff, 0]); // CREATEBRUSHINDIRECT red
    record(37, [1]); // SELECTOBJECT
    record(43, [10, 10, 90, 40]); // RECTANGLE
    record(14, [0, 0, 0]); // EOF
    const emf = Uint8Array.from(records.flat());
    const converted = convertMetafile(emf);
    expect(converted?.mediaType).toBe("image/svg+xml");
    const svg = new TextDecoder().decode(converted!.data);
    expect(svg).toContain('fill="#FF0000"');
    expect(svg).toMatch(/viewBox="0 0 100 50"/);
  });

  it("decodes uncompressed TIFF to PNG", () => {
    const width = 2;
    const height = 1;
    const pixels = [255, 0, 0, 0, 0, 255];
    const entries: Array<[number, number, number, number]> = [[256, 3, 1, width], [257, 3, 1, height], [258, 3, 1, 8], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 0], [277, 3, 1, 3], [278, 3, 1, height], [279, 4, 1, pixels.length]];
    const ifdOffset = 8;
    const dataOffset = ifdOffset + 2 + entries.length * 12 + 4;
    const buffer = new DataView(new ArrayBuffer(dataOffset + pixels.length));
    buffer.setUint8(0, 0x49);
    buffer.setUint8(1, 0x49);
    buffer.setUint16(2, 42, true);
    buffer.setUint32(4, ifdOffset, true);
    buffer.setUint16(ifdOffset, entries.length, true);
    entries.forEach(([tag, type, count, value], index) => {
      const at = ifdOffset + 2 + index * 12;
      buffer.setUint16(at, tag, true);
      buffer.setUint16(at + 2, type, true);
      buffer.setUint32(at + 4, count, true);
      const actual = tag === 273 ? dataOffset : value;
      if (type === 3) buffer.setUint16(at + 8, actual, true);
      else buffer.setUint32(at + 8, actual, true);
    });
    pixels.forEach((value, index) => buffer.setUint8(dataOffset + index, value));
    const converted = convertTiff(new Uint8Array(buffer.buffer));
    expect(converted?.mediaType).toBe("image/png");
    expect([...converted!.data.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});

describe("DOCX engine: equations", () => {
  it("converts Office Math to MathML", async () => {
    const result = await convert({
      body: `<w:p><m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f><m:r><m:t>+</m:t></m:r><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e><m:r><m:t>y</m:t></m:r></m:e></m:rad></m:oMath></m:oMathPara></w:p>`,
    });
    const html = allHtml(result);
    expect(html).toContain('<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"');
    expect(html).toContain("<mfrac><mi>a</mi><mi>b</mi></mfrac>");
    expect(html).toContain("<msup><mi>x</mi><mn>2</mn></msup>");
    expect(html).toContain("<msqrt><mi>y</mi></msqrt>");
    expect(result.stats.equations).toBe(1);
  });
});

describe("DOCX engine: page setup", () => {
  it("reads page geometry, columns and header/footer templates", async () => {
    const result = await convert({
      rels: [{ id: "rIdF", type: "footer", target: "footer1.xml" }],
      parts: {
        "word/footer1.xml": `<?xml version="1.0"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Página </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
      },
      body: `${p("texto")}<w:sectPr><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:num="2" w:space="708"/></w:sectPr>`,
    });
    expect(result.pageSetup.mainSection.pageWidthPt).toBeCloseTo(595.3, 0);
    expect(result.pageSetup.mainSection.columns.count).toBe(2);
    expect(result.pageSetup.templates.default.footer).toContain('class="pageNumber"');
    expect(result.pageSetup.templates.default.footer).toContain("Página");
    const sheet = css(result);
    expect(sheet).toMatch(/@media print/);
    expect(sheet).toMatch(/size:\s*595\.3\d*pt 841\.9\d*pt/);
    expect(sheet).toMatch(/column-count:\s*2/);
  });
});

describe("DOCX metadata", () => {
  it("reads and writes core properties", async () => {
    const bytes = await buildDocx({ body: p("x"), core: { title: "Relatório anual", creator: "Autora", language: "pt-BR", keywords: "a, b" }, app: { pages: 12, words: 3400 } });
    const metadata = await readDocxMetadata(bytes, parseXml);
    expect(metadata.title).toBe("Relatório anual");
    expect(metadata.author).toBe("Autora");
    expect(metadata.language).toBe("pt-BR");
    expect(metadata.pages).toBe(12);
    const serialize = (document: Document) => new window.XMLSerializer().serializeToString(document);
    const updated = await writeDocxCoreMetadata(bytes, parseXml, serialize, { title: "Novo", author: "Outra" });
    const reread = await readDocxMetadata(updated, parseXml);
    expect(reread.title).toBe("Novo");
    expect(reread.author).toBe("Outra");
    expect(reread.language).toBe("pt-BR");
  });

  it("ignores Word's placeholder titles", async () => {
    const metadata = await readDocxMetadata(await buildDocx({ body: p("x"), core: { title: "Microsoft Word - rascunho.doc" } }), parseXml);
    expect(metadata.title).toBeUndefined();
  });
});
