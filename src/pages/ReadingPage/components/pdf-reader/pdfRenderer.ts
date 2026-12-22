export type PdfRenderer = "pdfjs";

export const DEFAULT_PDF_RENDERER: PdfRenderer = "pdfjs";

const PDF_HASH_PATTERN = /^[a-f0-9]{64}$/i;

export function normalizePdfRenderer(_value?: string | null): PdfRenderer {
  return "pdfjs";
}

export function createPdfJsSourceUrl(fileHash: string): string | null {
  if (!PDF_HASH_PATTERN.test(fileHash)) {
    return null;
  }

  return `lyceum-pdf://document/${fileHash}.pdf`;
}

/** Lyceum UI language → PDF.js locale folder (pt-br → pt-BR, es → es-ES…). */
export function pdfJsLocale(language: string | undefined): string | null {
  const code = (language ?? "").toLowerCase();
  if (!code) return null;
  const base = code.split(/[-_]/)[0]!;
  const map: Record<string, string> = { pt: "pt-BR", en: "en-US", es: "es-ES", fr: "fr", de: "de" };
  if (code === "pt-pt") return "pt-PT";
  return map[base] ?? base;
}

export function createPdfJsViewerUrl(options: {
  fileHash: string;
  fileName?: string;
  language?: string;
  /** Another address than the file's own (pages set for a look). */
  sourceUrl?: string;
}): { viewerUrl: string; sourceUrl: string } | null {
  const sourceUrl = options.sourceUrl ?? createPdfJsSourceUrl(options.fileHash);
  if (!sourceUrl) {
    return null;
  }

  const viewerUrl = new URL("lyceum-pdfjs://viewer/web/viewer.html");
  viewerUrl.searchParams.set("file", sourceUrl);
  viewerUrl.searchParams.set("disablehistory", "true");
  const locale = pdfJsLocale(options.language);
  if (locale) viewerUrl.searchParams.set("lang", locale);

  if (options.fileName) {
    viewerUrl.searchParams.set("title", options.fileName);
  }

  return {
    viewerUrl: viewerUrl.toString(),
    sourceUrl,
  };
}
