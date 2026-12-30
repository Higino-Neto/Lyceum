import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import {
  DEFAULT_LANGUAGE,
  DEFAULT_NAMESPACE,
  SUPPORTED_LANGUAGES,
  getLanguageDefinition,
} from "./config";
import { detectLanguage, getPreferredLanguages } from "./detectLanguage";
import type { Translate } from "./keys";
import { setLanguage } from "./setLanguage";
import { englishResources, NAMESPACE_KEYS } from "./resources";
import { readStoredLanguage, writeStoredLanguage } from "./storage";

const initialLanguage = detectLanguage({
  storedLanguage: readStoredLanguage(),
  preferredLanguages: getPreferredLanguages(),
});

i18next.use(initReactI18next).init({
  resources: { [DEFAULT_LANGUAGE]: englishResources },
  lng: DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: SUPPORTED_LANGUAGES.map((language) => language.code),
  defaultNS: DEFAULT_NAMESPACE,
  ns: NAMESPACE_KEYS,
  interpolation: {
    escapeValue: false,
  },
  react: {
    useSuspense: false,
  },
  returnNull: false,
  // Resources are inline, so initialise synchronously: `t()` works as soon as
  // this module is imported, before `i18nReady` settles.
  initAsync: false,
});

function applyDocumentLanguage(language: string) {
  if (typeof document === "undefined") return;

  const { dir } = getLanguageDefinition(language);
  document.documentElement.lang = language;
  document.documentElement.dir = dir;
  void window.api?.setAppLanguage?.(language)?.catch?.(() => undefined);
}

// Only a language the user picks is remembered; the boot-time switch to the
// detected language must not pin it (a later OS language change still applies).
let bootComplete = false;

i18next.on("languageChanged", (language) => {
  if (bootComplete) writeStoredLanguage(language);
  applyDocumentLanguage(language);
});

applyDocumentLanguage(i18next.language);

/**
 * Resolves once the detected language is loaded and active. Entry points wait
 * for it before the first render, so the UI never flashes in English.
 */
export const i18nReady: Promise<void> = (
  initialLanguage === DEFAULT_LANGUAGE ? Promise.resolve() : setLanguage(initialLanguage)
)
  .catch((error) => {
    console.error("[i18n] failed to load language", initialLanguage, error);
  })
  .finally(() => {
    bootComplete = true;
  });

/**
 * Imperative translation for code that runs outside React (API error messages,
 * toasts helpers, Electron main/preload helpers).
 */
export const translate: Translate = (key, options) =>
  i18next.t(key, options ?? {}) as string;

export { i18next };
export { ensureLanguageLoaded, setLanguage } from "./setLanguage";
export { useTranslation } from "./useTranslation";
export { useLanguage } from "./useLanguage";
export { default as LanguageSwitcher } from "./LanguageSwitcher";
export {
  compareText,
  formatDate,
  formatDuration,
  formatNumber,
  formatShortDate,
  getActiveLocale,
  getShortMonthNames,
  getWeekdayInitials,
  getWeekdayShortNames,
  normalizeCase,
} from "./format";
export * from "./config";
export type { TranslationKey, Translate, TranslateOptions } from "./keys";
export type { TranslationResources } from "./resources";
