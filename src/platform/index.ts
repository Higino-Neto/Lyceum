import type { GoogleTranslation } from "../features/language-learning/googleTranslate";
import type { PackLookupResult } from "../core/dictionary-packs";

export interface DictionaryCatalogEntry {
  id: string;
  name: string;
  sourceLang: string;
  targetLang: string;
  size?: number;
  headwords?: number;
  isDownloaded?: boolean;
}

/**
 * Offline dictionaries and online translation used by the learning reader.
 * The main process implements it (`window.api`).
 */
export interface LearningBridge {
  dictionaryGetIndex(): Promise<DictionaryCatalogEntry[]>;
  dictionaryLookup(word: string, dictId?: string): Promise<{ found: boolean; content?: string }>;
  dictionaryDownload(id: string): Promise<{ success: boolean; error?: string }>;
  dictionaryDelete?(id: string): Promise<boolean>;
  /** Structured lookup in an installed Wiktionary pack (`src/core/dictionary-packs`). */
  dictionaryPackLookup?(word: string, lang: string, target: string, lemmaHint?: string | null): Promise<PackLookupResult>;
  onDictionaryDownloadProgress?(callback: (data: { dictId: string; progress: number }) => void): () => void;
  languageLearningTranslateOnline?(text: string, source: string, target: string):
    Promise<{ success: true; translation: string } | { success: false; error: string }>;
  languageLearningTranslateGoogle?(text: string, source: string, target: string, uiLanguage?: string):
    Promise<{ success: true; result: GoogleTranslation } | { success: false; error: string }>;
}

/** The Electron preload API, or `null` where it does not exist (tests, workers). */
export function getLearningBridge(): Partial<LearningBridge> | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { api?: Partial<LearningBridge> }).api) ?? null;
}
