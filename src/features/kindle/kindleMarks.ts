import type { LookedUpWord } from "../../core/language-learning";

export type KindleWord = LookedUpWord;

export interface KindleMarks {
  passages: number;
  words: KindleWord[];
}
