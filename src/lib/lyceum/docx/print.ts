import type { DocxConversion } from "./convert";
import { dataUri } from "./media";

/**
 * One self-contained HTML document for paginated output (DOCX → PDF): every
 * chapter in order, the generated stylesheet (whose @media print block holds
 * the document's own @page geometry and section columns) and every resource
 * inlined as a data URI, so Chromium's printToPDF needs no file access.
 */
export function buildDocxPrintDocument(conversion: DocxConversion, options: { title?: string; language?: string } = {}): string {
  const decoder = new TextDecoder();
  const byHref = new Map(conversion.resources.map((resource) => [resource.href, resource]));
  const inline = (text: string) => text.replace(/(?:\.\.\/)+((?:images|fonts|media)\/[^"')\s]+)/g, (match, href: string) => {
    const resource = byHref.get(href);
    return resource ? dataUri(resource.mediaType, resource.data) : match;
  });
  const stylesheet = byHref.get(conversion.stylesheetHref);
  const css = stylesheet ? inline(decoder.decode(stylesheet.data)) : "";
  const body = conversion.chapters
    .map((chapter) => `<section class="docx-chapter">${inline(`${chapter.printBefore ?? ""}${chapter.html}${chapter.printAfter ?? ""}`)}</section>`)
    .join("\n");
  const title = (options.title ?? conversion.metadata.title ?? "").replace(/[<&>]/g, "");
  const language = options.language ?? conversion.metadata.language ?? "";
  return `<!DOCTYPE html>
<html${language ? ` lang="${language.replace(/"/g, "")}"` : ""}>
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>${css}</style>
<style>@media print{body{overflow-wrap:break-word}html,body{overflow-x:clip}.docx-chapter{margin:0}aside.docx-footnotes{break-inside:auto}.docx-cols{flex-wrap:nowrap}.docx-section{position:relative;z-index:0}.docx-abs{position:absolute!important;display:inline-block!important;left:var(--docx-x);margin:var(--docx-y) 0 0 0!important;max-width:none!important}.docx-behind{z-index:-1}}</style>
</head>
<body class="docx-print">
${body}
</body>
</html>`;
}
