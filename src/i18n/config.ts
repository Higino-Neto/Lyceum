/**
 * Language used when the user's system language has no translation, and the
 * fallback for any key a translation does not provide. English is the
 * reference shape every other language is checked against.
 */
export const DEFAULT_LANGUAGE = "en";

export const LANGUAGE_STORAGE_KEY = "lyceum:language";

export const SUPPORTED_LANGUAGES = [
  {
    code: "pt-BR",
    label: "Português (Brasil)",
    englishName: "Portuguese (Brazil)",
    intlLocale: "pt-BR",
    dir: "ltr",
    matchTags: ["pt-br", "pt"],
  },
  {
    code: "en",
    label: "English",
    englishName: "English",
    intlLocale: "en-US",
    dir: "ltr",
    matchTags: ["en-us", "en-gb", "en"],
  },
  {
    code: "es",
    label: "Español",
    englishName: "Spanish",
    intlLocale: "es",
    dir: "ltr",
    matchTags: ["es-es", "es-419", "es-mx", "es"],
  },
  {
    code: "fr",
    label: "Français",
    englishName: "French",
    intlLocale: "fr-FR",
    dir: "ltr",
    matchTags: ["fr-fr", "fr-ca", "fr"],
  },
  {
    code: "de",
    label: "Deutsch",
    englishName: "German",
    intlLocale: "de-DE",
    dir: "ltr",
    matchTags: ["de-de", "de-at", "de-ch", "de"],
  },
] as const;

export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

export type LanguageDefinition = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_NAMESPACE = "common";

export function isSupportedLanguage(
  code: string | undefined | null,
): code is SupportedLanguageCode {
  if (!code) return false;
  return SUPPORTED_LANGUAGES.some((language) => language.code === code);
}

export function getLanguageDefinition(
  code: string,
): LanguageDefinition {
  return (
    SUPPORTED_LANGUAGES.find((language) => language.code === code) ??
    (SUPPORTED_LANGUAGES.find((language) => language.code === DEFAULT_LANGUAGE) as LanguageDefinition)
  );
}

/**
 * Locale used for `Intl` formatting (dates, numbers, relative time).
 * Falls back to the language code itself when the platform lacks the locale.
 */
export function getIntlLocale(code: string = DEFAULT_LANGUAGE): string {
  const locale = getLanguageDefinition(code).intlLocale;

  try {
    Intl.DateTimeFormat.supportedLocalesOf(locale);
    return locale;
  } catch {
    return code;
  }
}
