import { createReviewItem, type LearningAnnotation } from "../../core/language-learning";
import type { LearningClient } from "../language-learning/learningClient";

/** A word looked up while reading on a Kindle. */
export interface KindleWord {
  word: string;
  lemma: string;
  language: string;
  sentence: string;
  /** Marked as mastered on the device. */
  learned: boolean;
  addedAt: string;
  bookKey: string;
  bookTitle: string;
}

export interface KindleMarks {
  passages: number;
  words: KindleWord[];
}

/** The annotations that say which words were looked up in which book. */
export const BOOK_WORD = "book-word";

const keyOf = ({ lemma, language }: KindleWord) => (language === "de" ? lemma : lemma.toLocaleLowerCase());

/**
 * Adds the words to the vocabulary of their languages, and remembers in which
 * book each was found. What the reader already said about a word is kept.
 * Returns how many are new.
 */
export async function saveKindleWords(client: LearningClient, words: readonly KindleWord[]): Promise<number> {
  const known = new Set((await client.listAnnotations()).filter(({ category }) => category === BOOK_WORD).map(({ id }) => id));
  const fresh = new Map<string, { word: KindleWord; annotation: LearningAnnotation }>();
  for (const word of words) {
    const id = `${BOOK_WORD}:${word.bookKey}:${word.language}:${keyOf(word)}`;
    if (known.has(id)) continue;
    fresh.set(id, {
      word,
      annotation: {
        id,
        documentId: word.bookKey,
        targetType: "token",
        targetId: `${word.language}:${keyOf(word)}`,
        // A book the library does not have is known only by its title.
        chapterId: word.bookTitle,
        quote: word.sentence,
        note: word.word,
        category: BOOK_WORD,
        createdAt: word.addedAt,
        updatedAt: word.addedAt,
      },
    });
  }

  const byLanguage = new Map<string, Map<string, KindleWord>>();
  for (const { word } of fresh.values()) {
    const list = byLanguage.get(word.language) ?? new Map<string, KindleWord>();
    byLanguage.set(word.language, list.set(keyOf(word), word));
  }
  for (const [language, list] of byLanguage) {
    if (language === "und") continue;
    const { lemmas } = await client.loadKnowledge(language);
    const reviewed = new Set((await client.listReviewItems(language)).map(({ key }) => key));
    const unsaid = [...list].filter(([key]) => (lemmas[key]?.state ?? "unknown") === "unknown");
    if (unsaid.length === 0) continue;
    await client.setLemmaStates(unsaid.map(([key, word]) => ({ language, key, label: word.lemma, state: word.learned ? "known" as const : "learning" as const })));
    await client.upsertReviewItems(unsaid.filter(([key, word]) => !word.learned && !reviewed.has(key)).map(([key, word]) => createReviewItem({
      language, key, itemType: "lexeme", label: word.lemma, context: word.sentence || null, contextForm: word.word,
    })));
  }
  // Last, so that words cut short by an error are brought by the next try.
  for (const { annotation } of fresh.values()) await client.saveAnnotation(annotation);
  return fresh.size;
}
