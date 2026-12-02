import { DEFAULT_LANGUAGE, getIntlLocale, type SupportedLanguageCode } from "./config";
import { englishResources, type TranslationResources } from "./resources";

type ResourceLoader = () => Promise<TranslationResources>;

/**
 * Every language except English lives in its own chunk, so adding languages
 * does not grow the startup bundle. Each `locales/<code>.ts` is typed against
 * the English shape, so a missing key still fails the build.
 */
const LOADERS: Record<SupportedLanguageCode, ResourceLoader> = {
  en: async () => englishResources,
  "pt-BR": () => import("./locales/pt-br").then((module) => module.default),
  es: () => import("./locales/es").then((module) => module.default),
  fr: () => import("./locales/fr").then((module) => module.default),
  de: () => import("./locales/de").then((module) => module.default),
};

export async function loadLanguageResources(
  code: SupportedLanguageCode,
): Promise<TranslationResources> {
  const resources = await LOADERS[code]();
  return code === DEFAULT_LANGUAGE ? resources : fillPluralGaps(resources, getIntlLocale(code));
}

type JsonTree = { [key: string]: string | JsonTree };

/**
 * Translations are written with the forms English uses (`_one` / `_other`),
 * but several languages have more CLDR categories: Portuguese, Spanish and
 * French use `many` for counts such as 1 000 000. A missing form makes
 * i18next fall back to English mid-sentence, so every category the language
 * needs and the file lacks is filled with its `_other` text.
 */
export function fillPluralGaps<T>(resources: T, locale: string): T {
  let categories: readonly string[];
  try {
    categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  } catch {
    return resources;
  }
  const needed = categories.filter((category) => category !== "other");
  if (needed.length === 0) return resources;

  const fill = (tree: JsonTree): JsonTree => {
    const result: JsonTree = {};
    for (const [key, value] of Object.entries(tree)) {
      result[key] = typeof value === "string" ? value : fill(value);
    }
    for (const [key, value] of Object.entries(tree)) {
      if (typeof value !== "string" || !key.endsWith("_other")) continue;
      const base = key.slice(0, -"_other".length);
      for (const category of needed) {
        const sibling = `${base}_${category}`;
        if (!(sibling in result)) result[sibling] = value;
      }
    }
    return result;
  };

  return fill(resources as unknown as JsonTree) as unknown as T;
}
