import { BOOK_WORD, type KnowledgeSnapshot, type KnowledgeState, type LearningAnnotation } from "../../core/language-learning";

/** One time a word was looked up. */
export interface WordLookup {
  id: string;
  form: string;
  sentence: string;
  bookKey: string;
  bookTitle: string;
  at: string;
}

export interface VocabularyWord {
  /** Language and key, the same in every book. */
  id: string;
  language: string;
  key: string;
  label: string;
  /** Whether it was said to be known; what is not, is to be learned. */
  mastered: boolean;
  /** The translation written by the reader. */
  translation: string | null;
  /** The last one first. */
  lookups: WordLookup[];
}

const isMastered = (state: KnowledgeState | undefined) => state === "known" || state === "ignored";

export function vocabularyOf(annotations: LearningAnnotation[], states: ReadonlyMap<string, KnowledgeSnapshot["lemmas"]>): VocabularyWord[] {
  const words = new Map<string, VocabularyWord>();
  for (const { id, targetId, category, note, quote, documentId, chapterId, createdAt } of annotations) {
    if (category !== BOOK_WORD) continue;
    let word = words.get(targetId);
    if (!word) {
      const cut = targetId.indexOf(":");
      const [language, key] = [targetId.slice(0, cut), targetId.slice(cut + 1)];
      const said = states.get(language)?.[key];
      word = { id: targetId, language, key, label: said?.label || key, mastered: isMastered(said?.state), translation: said?.translation || null, lookups: [] };
      words.set(targetId, word);
    }
    word.lookups.push({ id, form: note, sentence: quote, bookKey: documentId, bookTitle: chapterId, at: createdAt });
  }
  for (const { lookups } of words.values()) lookups.sort((a, b) => b.at.localeCompare(a.at));
  return [...words.values()];
}

export type WordOrder = "newest" | "oldest";

/** The words by when they were last looked up. */
export function byLastLookup(words: readonly VocabularyWord[], order: WordOrder): VocabularyWord[] {
  const way = order === "newest" ? -1 : 1;
  return [...words].sort((a, b) => way * a.lookups[0]!.at.localeCompare(b.lookups[0]!.at) || a.label.localeCompare(b.label));
}

/** Runs of words last looked up in the same month, in the order given. */
export function byMonth(words: readonly VocabularyWord[]): { month: string; words: VocabularyWord[] }[] {
  const months: { month: string; words: VocabularyWord[] }[] = [];
  for (const word of words) {
    const at = new Date(word.lookups[0]!.at);
    const month = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`;
    if (months.at(-1)?.month !== month) months.push({ month, words: [] });
    months.at(-1)!.words.push(word);
  }
  return months;
}

export const plainLetters = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The place of the form in its sentence, or null. */
export function formIn(sentence: string, form: string): [number, number] | null {
  const lower = sentence.toLocaleLowerCase();
  const sought = form.toLocaleLowerCase();
  if (!sought || lower.length !== sentence.length) return null;
  const letter = /[\p{L}\p{M}]/u;
  let first = -1;
  for (let at = lower.indexOf(sought); at >= 0; at = lower.indexOf(sought, at + 1)) {
    if (first < 0) first = at;
    if (!letter.test(lower[at - 1] ?? "") && !letter.test(lower[at + sought.length] ?? "")) return [at, at + sought.length];
  }
  return first < 0 ? null : [first, first + sought.length];
}

const cell = (text: string) => text.replace(/\s+/g, " ").trim();

/** One word a line, with tabs between word, meaning and sentence: what Anki and spreadsheets take. */
export function asTable(words: readonly { label: string; meaning: string; sentence: string }[]): string {
  return words.map(({ label, meaning, sentence }) => [label, meaning, sentence].map(cell).join("\t")).join("\n");
}
