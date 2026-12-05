import { buildDocxEpub } from "../lib/lyceum/docx/epub";
import { convertDocx } from "../lib/lyceum/docx/convert";
import { createXmlParser } from "../lib/lyceum/docx/xml";

/** Word documents are converted to EPUB on import; the reader then treats them like any book. */
export function isDocxFile(file: { name: string; type?: string }) {
  return file.name.toLowerCase().endsWith(".docx")
    || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

function browserXhtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const body = new XMLSerializer().serializeToString(parsed.documentElement);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n${body}`;
}

export async function docxFileToEpub(file: File): Promise<File> {
  const conversion = await convertDocx(new Uint8Array(await file.arrayBuffer()), {
    parseXml: createXmlParser(DOMParser),
  });
  const bytes = await buildDocxEpub(conversion, { toXhtml: browserXhtml });
  const name = file.name.replace(/\.docx$/i, "") + ".epub";
  return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: "application/epub+zip", lastModified: file.lastModified });
}
