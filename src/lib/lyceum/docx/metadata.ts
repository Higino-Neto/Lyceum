import { OpcPackage } from "./opc";
import { descendants, firstDescendant, type XmlParser } from "./xml";

export interface DocxMetadata {
  title?: string;
  author?: string;
  description?: string;
  subject?: string;
  keywords?: string[];
  language?: string;
  created?: string;
  modified?: string;
  lastModifiedBy?: string;
  category?: string;
  company?: string;
  pages?: number;
  words?: number;
  characters?: number;
  application?: string;
}

/** Titles Word fills in automatically ("Documento1", "Microsoft Word - x.docx"). */
const PLACEHOLDER_TITLE = /^(?:documento?\s*\d*|document\s*\d*|doc\d+|untitled|sem t[ií]tulo|t[ií]tulo|title|microsoft word\b.*|.*\.(?:docx?|dotx?|rtf|odt|pdf|txt))$/i;

export function isPlaceholderDocxTitle(title: string | undefined): boolean {
  return !title || PLACEHOLDER_TITLE.test(title.trim());
}

function text(document: Document | null, localName: string): string | undefined {
  const value = firstDescendant(document, localName)?.textContent?.replace(/\s+/g, " ").trim();
  return value || undefined;
}

export async function readDocxMetadataFromPackage(opc: OpcPackage): Promise<DocxMetadata> {
  const corePath = (await opc.partOfKind("", "coreProperties")) ?? (opc.has("docProps/core.xml") ? "docProps/core.xml" : null);
  const appPath = (await opc.partOfKind("", "extendedProperties")) ?? (opc.has("docProps/app.xml") ? "docProps/app.xml" : null);
  const core = corePath ? await opc.xml(corePath) : null;
  const app = appPath ? await opc.xml(appPath) : null;
  const keywordsRaw = text(core, "keywords");
  const number = (localName: string) => {
    const value = Number(text(app, localName));
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const title = text(core, "title");
  return {
    title: isPlaceholderDocxTitle(title) ? undefined : title,
    author: text(core, "creator"),
    description: text(core, "description"),
    subject: text(core, "subject"),
    keywords: keywordsRaw ? keywordsRaw.split(/[;,]/).map((keyword) => keyword.trim()).filter(Boolean) : undefined,
    language: text(core, "language"),
    created: text(core, "created"),
    modified: text(core, "modified"),
    lastModifiedBy: text(core, "lastModifiedBy"),
    category: text(core, "category"),
    company: text(app, "Company"),
    pages: number("Pages"),
    words: number("Words"),
    characters: number("Characters"),
    application: text(app, "Application"),
  };
}

export async function readDocxMetadata(bytes: Uint8Array | ArrayBuffer, parseXml: XmlParser): Promise<DocxMetadata> {
  const opc = await OpcPackage.open(bytes, parseXml);
  return readDocxMetadataFromPackage(opc);
}

/** The thumbnail Word stores when "Save thumbnail" is on (docProps/thumbnail.*). */
export async function readDocxThumbnail(bytes: Uint8Array | ArrayBuffer, parseXml: XmlParser): Promise<Uint8Array | null> {
  const opc = await OpcPackage.open(bytes, parseXml);
  const part = (await opc.partOfKind("", "thumbnail")) ?? ["docProps/thumbnail.jpeg", "docProps/thumbnail.jpg", "docProps/thumbnail.png"].find((name) => opc.has(name)) ?? null;
  return part ? opc.bytes(part) : null;
}

/** Writes title/author/etc. into docProps/core.xml, returning the new DOCX bytes. */
export async function writeDocxCoreMetadata(
  bytes: Uint8Array | ArrayBuffer,
  parseXml: XmlParser,
  serialize: (document: Document) => string,
  fields: { title?: string; author?: string; description?: string; subject?: string; keywords?: string[]; language?: string },
): Promise<Uint8Array> {
  const opc = await OpcPackage.open(bytes, parseXml);
  const corePath = (await opc.partOfKind("", "coreProperties")) ?? "docProps/core.xml";
  const NS = {
    cp: "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
    dc: "http://purl.org/dc/elements/1.1/",
    dcterms: "http://purl.org/dc/terms/",
    xsi: "http://www.w3.org/2001/XMLSchema-instance",
  };
  let document = await opc.xml(corePath);
  if (!document) {
    document = parseXml(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="${NS.cp}" xmlns:dc="${NS.dc}" xmlns:dcterms="${NS.dcterms}" xmlns:xsi="${NS.xsi}"></cp:coreProperties>`);
    await ensureCoreRelationship(opc, corePath);
  }
  const root = document.documentElement;
  const setField = (namespace: string, qualified: string, value: string | undefined) => {
    if (value === undefined) return;
    const localName = qualified.split(":")[1]!;
    let node = descendants(root, localName).find((candidate) => candidate.namespaceURI === namespace);
    if (!value) {
      node?.parentNode?.removeChild(node);
      return;
    }
    if (!node) {
      node = document!.createElementNS(namespace, qualified);
      root.appendChild(node);
    }
    node.textContent = value;
  };
  setField(NS.dc, "dc:title", fields.title);
  setField(NS.dc, "dc:creator", fields.author);
  setField(NS.dc, "dc:description", fields.description);
  setField(NS.dc, "dc:subject", fields.subject);
  setField(NS.cp, "cp:keywords", fields.keywords ? fields.keywords.join(", ") : undefined);
  setField(NS.dc, "dc:language", fields.language);
  const modified = descendants(root, "modified")[0];
  if (modified) modified.textContent = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const xml = serialize(document);
  opc.zip.file(corePath, xml.startsWith("<?xml") ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`);
  return opc.zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

async function ensureCoreRelationship(opc: OpcPackage, corePath: string) {
  const relsPath = "_rels/.rels";
  const xml = (await opc.text(relsPath)) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  if (xml.includes("core-properties")) return;
  const updated = xml.replace("</Relationships>", `<Relationship Id="rIdLyceumCore" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="${corePath}"/></Relationships>`);
  opc.zip.file(relsPath, updated);
  const types = (await opc.text("[Content_Types].xml")) ?? "";
  if (types && !types.includes(`/${corePath}`)) {
    opc.zip.file("[Content_Types].xml", types.replace("</Types>", `<Override PartName="/${corePath}" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`));
  }
}
