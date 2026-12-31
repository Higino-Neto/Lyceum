import type { KnowledgeRecord, KnowledgeSnapshot, LearningAnnotation } from "./model";

/** A word looked up while reading somewhere else, such as on a Kindle. */
export interface LookedUpWord {
  word: string;
  lemma: string;
  language: string;
  sentence: string;
  /** Marked as mastered on the device. */
  learned: boolean;
  /** When it was looked up. */
  addedAt: string;
  bookKey: string;
  bookTitle: string;
}

/** One annotation for each time a word was looked up. */
export const BOOK_WORD = "book-word";
/** Remembers that the device had the word as mastered, so it is only said once. */
export const BOOK_WORD_MASTERED = "book-word-mastered";
/** Books that are not in the library have a key of their own. */
export const OUTSIDE_BOOK = "kindle:";

const keyOf = ({ lemma, language }: LookedUpWord) => (language === "de" ? lemma : lemma.toLocaleLowerCase());
const lookupOf = (at: string, word: string) => `${at}|${word.toLocaleLowerCase()}`;

export interface LookupPlan {
  annotations: LearningAnnotation[];
  states: Array<Omit<KnowledgeRecord, "updatedAt" | "lookupCount">>;
  /** Lookups that were not here yet. */
  added: number;
}

/**
 * What bringing the words of a device changes. Bringing them again changes
 * nothing, in any order and as many times as it happens:
 *
 * - a lookup is the word and the moment, so it comes once, even if its book was
 *   added to the library since, which only moves it to that book;
 * - what was said about a word here is kept. The device decides for words it
 *   brings for the first time, and later only when it says "mastered" for the
 *   first time;
 * - what is no longer on the device stays here.
 */
export function planLookups(
  words: readonly LookedUpWord[],
  existing: readonly LearningAnnotation[],
  knowledgeOf: (language: string) => KnowledgeSnapshot["lemmas"],
  now: string,
): LookupPlan {
  const lookups = new Map<string, LearningAnnotation>();
  const seen = new Set<string>();
  const mastered = new Set<string>();
  for (const annotation of existing) {
    if (annotation.category === BOOK_WORD_MASTERED) mastered.add(annotation.targetId);
    if (annotation.category !== BOOK_WORD) continue;
    seen.add(annotation.targetId);
    lookups.set(lookupOf(annotation.createdAt, annotation.note), annotation);
  }

  const annotations = new Map<string, LearningAnnotation>();
  const onDevice = new Map<string, LookedUpWord[]>();
  let added = 0;
  for (const word of words) {
    const known = lookups.get(lookupOf(word.addedAt, word.word));
    const target = known?.targetId ?? `${word.language}:${keyOf(word)}`;
    onDevice.set(target, [...(onDevice.get(target) ?? []), word]);
    if (known) {
      // The book came to the library after its words.
      if (known.documentId !== word.bookKey && known.documentId.startsWith(OUTSIDE_BOOK)) {
        annotations.set(known.id, { ...known, documentId: word.bookKey, chapterId: word.bookTitle, updatedAt: now });
      }
      continue;
    }
    const annotation: LearningAnnotation = {
      id: `${BOOK_WORD}:${target}:${word.addedAt}:${word.word}`.slice(0, 200),
      documentId: word.bookKey,
      targetType: "token",
      targetId: target,
      // A book the library does not have is known only by its title.
      chapterId: word.bookTitle,
      quote: word.sentence,
      note: word.word,
      category: BOOK_WORD,
      createdAt: word.addedAt,
      updatedAt: now,
    };
    lookups.set(lookupOf(word.addedAt, word.word), annotation);
    annotations.set(annotation.id, annotation);
    added += 1;
  }

  const states: LookupPlan["states"] = [];
  for (const [target, found] of onDevice) {
    const cut = target.indexOf(":");
    const [language, key] = [target.slice(0, cut), target.slice(cut + 1)];
    const before = knowledgeOf(language)[key];
    const state = before?.state ?? "unknown";
    const label = before?.label ?? found[0]!.lemma;
    // The device has one mark for each form: the word is mastered when all of them are.
    if (found.every(({ learned }) => learned)) {
      if (mastered.has(target)) continue;
      const last = found[found.length - 1]!;
      const id = `${BOOK_WORD_MASTERED}:${target}`.slice(0, 200);
      annotations.set(id, {
        id, documentId: last.bookKey, targetType: "token", targetId: target, chapterId: last.bookTitle,
        quote: "", note: "", category: BOOK_WORD_MASTERED, createdAt: now, updatedAt: now,
      });
      if (state === "unknown" || state === "learning") states.push({ language, key, label, state: "known", translation: null, note: null });
    } else if (!seen.has(target)) {
      // Looked up after it was said to be known: the last act counts.
      const lookedUpSince = state === "known" && found.some(({ addedAt }) => addedAt > before!.updatedAt);
      if (state === "unknown" || lookedUpSince) states.push({ language, key, label, state: "learning", translation: null, note: null });
    }
  }
  return { annotations: [...annotations.values()], states, added };
}
