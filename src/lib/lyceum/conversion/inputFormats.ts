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

/**
 * Files only the new converter reads, by extension, and the format each is.
 * The library takes them when that converter is part of the build.
 */
export const NEXT_ENGINE_INPUT_EXTENSIONS: Readonly<Record<string, "md" | "odt" | "rtf" | "htmlz" | "fbz">> = {
  ".md": "md",
  ".markdown": "md",
  ".odt": "odt",
  ".rtf": "rtf",
  ".htmlz": "htmlz",
  ".fbz": "fbz",
};

/** Formats only the new converter reads. */
export const NEXT_ENGINE_ONLY_SOURCES: ReadonlySet<string> = new Set([
  ...Object.values(NEXT_ENGINE_INPUT_EXTENSIONS),
  ...Object.keys(NEXT_ENGINE_INPUT_EXTENSIONS).map((extension) => extension.slice(1)),
]);

/** Outputs only the new converter writes. */
export const NEXT_ENGINE_ONLY_OUTPUTS: ReadonlySet<string> = new Set(["kepub", "md", "fb2", "htmlz", "docx"]);
