/**
 * Source formats the conversion registry has an importer for. Kept here, free
 * of Node imports, so the renderer can offer exactly what the main process can
 * convert; a test compares it with `createDefaultConversionRegistry()`.
 */
export const CONVERTIBLE_INPUT_FORMATS = [
  "epub", "pdf", "txt", "html", "cbz", "cbr",
  "mobi", "azw", "azw3", "prc",
  "docx", "fb2",
] as const;

export type ConvertibleInputFormat = (typeof CONVERTIBLE_INPUT_FORMATS)[number];
