/** The languages of the reader's dictionary and translator. */
import { getIntlLocale } from "../../../../i18n";

export const SUPPORTED_LANGUAGES = [
  { code: "en", name: "Inglês", flag: "🇬🇧" },
  { code: "fr", name: "Francês", flag: "🇫🇷" },
  { code: "es", name: "Espanhol", flag: "🇪🇸" },
  { code: "de", name: "Alemão", flag: "🇩🇪" },
  { code: "it", name: "Italiano", flag: "🇮🇹" },
  { code: "ja", name: "Japonês", flag: "🇯🇵" },
  { code: "ko", name: "Coreano", flag: "🇰🇷" },
  { code: "zh", name: "Chinês", flag: "🇨🇳" },
  { code: "ru", name: "Russo", flag: "🇷🇺" },
  { code: "nl", name: "Holandês", flag: "🇳🇱" },
  { code: "pl", name: "Polonês", flag: "🇵🇱" },
  { code: "pt", name: "Português", flag: "🇧🇷" },
  { code: "la", name: "Latim", flag: "🇻🇦" },
] as const;

export type LanguageCode = typeof SUPPORTED_LANGUAGES[number]["code"];

/** Language name rendered in the active interface language, with the endonym as fallback. */
export function getLanguageDisplayName(code: LanguageCode, locale: string): string {
  const endonym = SUPPORTED_LANGUAGES.find((language) => language.code === code)?.name;
  try {
    const displayNames = new Intl.DisplayNames([getIntlLocale(locale)], { type: "language" });
    return displayNames.of(code) ?? endonym ?? code;
  } catch {
    return endonym ?? code;
  }
}

export type LookupSource = "cache" | "api" | "fallback";

export const DEFAULT_SOURCE_LANGUAGE: LanguageCode = "en";
export const DEFAULT_TARGET_LANGUAGE: LanguageCode = "pt";

export const DICTIONARY_SUPPORTED_LANGUAGES: LanguageCode[] = ["en", "fr", "es", "de", "it", "pt"];

export function isDictionarySupported(lang: LanguageCode): boolean {
  return DICTIONARY_SUPPORTED_LANGUAGES.includes(lang);
}

export interface DictionaryDefinition {
  definition: string;
  example?: string;
  synonyms?: string[];
}

export interface DictionaryLookupResult {
  word: string;
  phonetic?: string;
  audioUrl?: string;
  meanings: Array<{
    partOfSpeech: string;
    definitions: DictionaryDefinition[];
  }>;
  source: LookupSource;
  lookedUpAt?: number;
}

export interface TranslationResult {
  translatedText: string;
  provider: "mymemory" | "local-dictionary";
}
