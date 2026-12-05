import JSZip from "jszip";

/** Namespaces every fixture part declares, like Word does. */
export const DOCX_NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"',
].join(" ");

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface DocxRelationship {
  id: string;
  type: string;
  target: string;
  external?: boolean;
}

export interface DocxFixture {
  /** Inner XML of w:body. */
  body: string;
  styles?: string;
  numbering?: string;
  footnotes?: string;
  endnotes?: string;
  settings?: string;
  theme?: string;
  core?: { title?: string; creator?: string; description?: string; language?: string; keywords?: string };
  app?: { pages?: number; words?: number };
  /** Extra relationships of word/document.xml (type is the short name, e.g. "image"). */
  rels?: DocxRelationship[];
  /** Extra parts: path → content. */
  parts?: Record<string, string | Uint8Array>;
  /** Extra relationship files: path of the part → relationships. */
  partRels?: Record<string, DocxRelationship[]>;
  /** Put the main part somewhere else (tests _rels/.rels resolution). */
  mainPath?: string;
}

function relationshipsXml(relationships: DocxRelationship[]) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships
    .map((rel) => `<Relationship Id="${rel.id}" Type="${rel.type.includes("/") ? rel.type : `${REL}/${rel.type}`}" Target="${rel.target}"${rel.external ? ' TargetMode="External"' : ""}/>`)
    .join("")}</Relationships>`;
}

function relsPathFor(partPath: string) {
  const slash = partPath.lastIndexOf("/");
  return `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
}

export function wrapPart(root: string, inner: string) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${root} ${DOCX_NS}>${inner}</w:${root}>`;
}

export async function buildDocx(fixture: DocxFixture): Promise<Uint8Array> {
  const zip = new JSZip();
  const main = fixture.mainPath ?? "word/document.xml";
  const directory = main.slice(0, main.lastIndexOf("/"));
  const rels: DocxRelationship[] = [...(fixture.rels ?? [])];
  const overrides: string[] = [`<Override PartName="/${main}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`];
  const addPart = (name: string, type: string, content: string | undefined, relType: string) => {
    if (content === undefined) return;
    zip.file(`${directory}/${name}`, content);
    rels.push({ id: `rIdAuto${rels.length}`, type: relType, target: name });
    overrides.push(`<Override PartName="/${directory}/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`);
  };
  zip.file(main, wrapPart("document", `<w:body>${fixture.body}</w:body>`));
  addPart("styles.xml", "wordprocessingml.styles+xml", fixture.styles !== undefined ? wrapPart("styles", fixture.styles) : undefined, "styles");
  addPart("numbering.xml", "wordprocessingml.numbering+xml", fixture.numbering !== undefined ? wrapPart("numbering", fixture.numbering) : undefined, "numbering");
  addPart("footnotes.xml", "wordprocessingml.footnotes+xml", fixture.footnotes !== undefined ? wrapPart("footnotes", fixture.footnotes) : undefined, "footnotes");
  addPart("endnotes.xml", "wordprocessingml.endnotes+xml", fixture.endnotes !== undefined ? wrapPart("endnotes", fixture.endnotes) : undefined, "endnotes");
  addPart("settings.xml", "wordprocessingml.settings+xml", fixture.settings !== undefined ? wrapPart("settings", fixture.settings) : undefined, "settings");
  if (fixture.theme) addPart("theme/theme1.xml", "theme+xml", fixture.theme, "theme");
  for (const [partPath, content] of Object.entries(fixture.parts ?? {})) zip.file(partPath, content);
  for (const [partPath, partRelationships] of Object.entries(fixture.partRels ?? {})) zip.file(relsPathFor(partPath), relationshipsXml(partRelationships));
  zip.file(relsPathFor(main), relationshipsXml(rels));
  const packageRels: DocxRelationship[] = [{ id: "rId1", type: "officeDocument", target: main }];
  if (fixture.core) {
    const core = fixture.core;
    zip.file("docProps/core.xml", `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">${core.title !== undefined ? `<dc:title>${core.title}</dc:title>` : ""}${core.creator ? `<dc:creator>${core.creator}</dc:creator>` : ""}${core.description ? `<dc:description>${core.description}</dc:description>` : ""}${core.language ? `<dc:language>${core.language}</dc:language>` : ""}${core.keywords ? `<cp:keywords>${core.keywords}</cp:keywords>` : ""}</cp:coreProperties>`);
    packageRels.push({ id: "rId2", type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", target: "docProps/core.xml" });
  }
  if (fixture.app) {
    zip.file("docProps/app.xml", `<?xml version="1.0"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">${fixture.app.pages ? `<Pages>${fixture.app.pages}</Pages>` : ""}${fixture.app.words ? `<Words>${fixture.app.words}</Words>` : ""}</Properties>`);
    packageRels.push({ id: "rId3", type: "extended-properties", target: "docProps/app.xml" });
  }
  zip.file("_rels/.rels", relationshipsXml(packageRels));
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${overrides.join("")}</Types>`);
  return zip.generateAsync({ type: "uint8array" });
}

/** A 2×2 red PNG. */
export const TINY_PNG = Uint8Array.from(Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001649444154789c63f8cfc0f09f8181e13f03c3ff0c0c000045bc07f9a8eb6ebe0000000049454e44ae426082", "hex"));

export function p(text: string, pPr = "", rPr = "") {
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

export function heading(level: number, text: string) {
  return p(text, `<w:pStyle w:val="Heading${level}"/>`);
}

export const HEADING_STYLES = [1, 2, 3]
  .map((level) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${36 - level * 4}"/></w:rPr></w:style>`)
  .join("") + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>`;

export function inlineImage(relId: string, widthEmu: number, heightEmu: number, alt = "") {
  return `<w:r><w:drawing><wp:inline><wp:extent cx="${widthEmu}" cy="${heightEmu}"/><wp:docPr id="1" name="Picture" descr="${alt}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${relId}"/></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${widthEmu}" cy="${heightEmu}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}
