const PAGE_WORD: Record<string, string> = { en: "Page", pt: "Página", es: "Página", fr: "Page", de: "Seite", it: "Pagina" };
const CHAPTER_WORD: Record<string, string> = { en: "Chapter", pt: "Capítulo", es: "Capítulo", fr: "Chapitre", de: "Kapitel", it: "Capitolo" };

function word(words: Record<string, string>, languages: Array<string | null | undefined>): string {
  for (const language of languages) {
    const match = words[(language || "").toLowerCase().split(/[-_]/)[0]!];
    if (match) return match;
  }
  return words.en!;
}

/** "Page 3" in the first known language given (app language, then the book's). */
export function pageTitle(pageNumber: number, ...languages: Array<string | null | undefined>): string {
  return `${word(PAGE_WORD, languages)} ${pageNumber}`;
}

/** "Chapter 3", for chapters the source left untitled. */
export function untitledChapterTitle(chapterNumber: number, ...languages: Array<string | null | undefined>): string {
  return `${word(CHAPTER_WORD, languages)} ${chapterNumber}`;
}
