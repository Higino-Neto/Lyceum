/** Names of people and books: how they are shown, sorted and told apart. Pure. */

const NOT_IN_FILE_NAMES = /[\\/:*?"<>|]/g;
/** Room is left for the extension and a "(2)" under the 255 bytes a system takes. */
const LONGEST_FILE_NAME = 180;

/** A title as the name of a file, without its extension. Empty when nothing of it can be used. */
export function fileNameFor(title: string): string {
  return [...title.replace(NOT_IN_FILE_NAMES, " ").replace(/\s+/g, " ").replace(/^\.+/, "").trim()].slice(0, LONGEST_FILE_NAME).join("").trim();
}

const NAME_SUFFIX = /^(?:jr|jr\.|sr|sr\.|ii|iii|iv|filho|neto|júnior|junior|sobrinho)$/i;

/** Catalogs write "Assis, Machado de, 1839-1908."; readers expect "Machado de Assis". */
export function displayName(name: string): string {
  const cleaned = name
    .replace(/\s+/g, " ")
    .replace(/[\s,;]+$/, "")
    .replace(/,?\s*\(?\d{4}\??\s*-\s*(?:\d{4}\??)?\)?\.?\s*$/, "")
    .trim()
    // The full stop that ends a catalog record, not the one of an initial.
    .replace(/(\p{Ll}{2})\.$/u, "$1");
  const parts = cleaned.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length !== 2 || NAME_SUFFIX.test(parts[1]!)) return cleaned;
  return `${parts[1]} ${parts[0]}`;
}

/** "Machado de Assis" → "Assis, Machado de"; "João Silva Neto" → "Silva Neto, João". */
export function sortName(name: string): string {
  const shown = displayName(name);
  if (shown.includes(",")) return shown;
  const words = shown.split(" ").filter(Boolean);
  if (words.length < 2) return shown;
  let surname = words.length - 1;
  if (NAME_SUFFIX.test(words[surname]!) && words.length > 2) surname -= 1;
  return `${words.slice(surname).join(" ")}, ${words.slice(0, surname).join(" ")}`;
}

const ARTICLES: Record<string, RegExp> = {
  en: /^(the|an|a)\s+(.+)$/i,
  pt: /^(os|as|o|a|uma|um)\s+(.+)$/i,
  es: /^(los|las|el|la|una|un)\s+(.+)$/i,
  fr: /^(les|le|la|une|un|l['’])\s*(.+)$/i,
  de: /^(der|die|das|eine|ein)\s+(.+)$/i,
};

/** Moves a leading article to the end ("O Cortiço" → "Cortiço, O"). Only when the language is known. */
export function sortTitle(title: string, language?: string | null): string {
  const cleaned = title.replace(/\s+/g, " ").trim();
  const match = ARTICLES[(language ?? "").slice(0, 2).toLowerCase()]?.exec(cleaned);
  // "La" of "Lautrec": the French pattern allows no space after an apostrophe only.
  if (!match || (!/['’]$/.test(match[1]!) && !/^\s/.test(cleaned.slice(match[1]!.length)))) return cleaned;
  return `${match[2]}, ${match[1]}`;
}

/** Same key for spellings of one person: order, accents, case and dots do not count. */
export function authorKey(name: string): string {
  return displayName(name).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Spellings that are likely one person, the one to keep first: in reading order, then the most used. */
export function groupAuthorSpellings<T extends { name: string; count: number }>(authors: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const author of authors) {
    const key = authorKey(author.name);
    if (key) groups.set(key, [...(groups.get(key) ?? []), author]);
  }
  return [...groups.values()].filter((group) => group.length > 1)
    .map((group) => group.sort((a, b) => Number(a.name.includes(",")) - Number(b.name.includes(",")) || b.count - a.count || a.name.localeCompare(b.name)));
}
