// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, SUPPORTED_LANGUAGES, type SupportedLanguageCode } from "../i18n/config";
import { detectLanguage } from "../i18n/detectLanguage";
import { i18next, setLanguage } from "../i18n";
import { fillPluralGaps, loadLanguageResources } from "../i18n/loaders";
import { NAMESPACE_KEYS, type TranslationResources } from "../i18n/resources";
import { readStoredLanguage, writeStoredLanguage } from "../i18n/storage";
import { localizedNote } from "../features/whats-new/releaseNotes";

type JsonTree = { [key: string]: string | JsonTree };

function flatten(tree: JsonTree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const PLURAL_SIBLING = /_(zero|one|two|few|many|other)$/;
const pluralBase = (key: string) => key.replace(PLURAL_SIBLING, "");

/** `{{name}}`, `{{count, number}}` and `<0>` / `</0>` tags must survive translation. */
function tokens(value: string): string[] {
  const placeholders = [...value.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)].map((m) => `{{${m[1]}}}`);
  const tags = [...value.matchAll(/<\/?(\d+)\s*\/?>/g)].map((m) => m[0].replace(/\s/g, ""));
  return [...new Set([...placeholders, ...tags])].sort();
}

const languages = SUPPORTED_LANGUAGES.map((language) => language.code);
const translated = languages.filter((code) => code !== DEFAULT_LANGUAGE);
const loaded = {} as Record<SupportedLanguageCode, TranslationResources>;

beforeAll(async () => {
  for (const code of languages) {
    // As the app sees them: plural forms the language needs are already filled.
    loaded[code] = await loadLanguageResources(code);
  }
});

describe("i18n resources", () => {
  const reference = () =>
    new Map(NAMESPACE_KEYS.map((ns) => [ns, flatten(loaded[DEFAULT_LANGUAGE][ns] as JsonTree)]));

  it.each(translated)("keeps %s in sync with the English shape", (code) => {
    const tree = loaded[code] as unknown as Record<string, JsonTree>;
    expect(Object.keys(tree).sort()).toEqual([...NAMESPACE_KEYS].sort());

    for (const namespace of NAMESPACE_KEYS) {
      const english = reference().get(namespace)!;
      const translation = flatten(tree[namespace]!);
      const englishBases = new Set([...english.keys()].map(pluralBase));

      expect(
        [...translation.keys()].filter((key) => !english.has(key) && !(PLURAL_SIBLING.test(key) && englishBases.has(pluralBase(key)))),
        `${code}/${namespace} has keys that are not in en`,
      ).toEqual([]);
      expect(
        [...english.keys()].filter((key) => !translation.has(key)),
        `en/${namespace} has keys missing from ${code}`,
      ).toEqual([]);
    }
  });

  it.each(languages)("never leaves a %s value empty", (code) => {
    for (const namespace of NAMESPACE_KEYS) {
      for (const [key, value] of flatten(loaded[code][namespace] as JsonTree)) {
        expect(value.trim().length > 0, `${code}/${namespace}/${key}`).toBe(true);
      }
    }
  });

  it.each(translated)("keeps every placeholder and tag in %s", (code) => {
    const problems: string[] = [];
    for (const namespace of NAMESPACE_KEYS) {
      const english = reference().get(namespace)!;
      for (const [key, value] of flatten(loaded[code][namespace] as JsonTree)) {
        const source = english.get(key) ?? english.get(`${pluralBase(key)}_other`);
        if (source === undefined) continue;
        // A singular form may spell the count out ("one page") instead of {{count}}.
        const expected = tokens(source).filter((t) => !(key.endsWith("_one") && t === "{{count}}"));
        const actual = tokens(value).filter((t) => !(key.endsWith("_one") && t === "{{count}}"));
        if (expected.join() !== actual.join()) problems.push(`${namespace}:${key} ${expected.join()} -> ${actual.join()}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it.each(translated)("actually translates %s (few strings identical to English)", (code) => {
    let total = 0;
    let identical = 0;
    for (const namespace of NAMESPACE_KEYS) {
      const english = reference().get(namespace)!;
      for (const [key, value] of flatten(loaded[code][namespace] as JsonTree)) {
        total += 1;
        if (english.get(key) === value) identical += 1;
      }
    }
    // Brand names, formats and units ("EPUB", "Kindle", "PDF") legitimately match.
    expect(identical / total).toBeLessThan(0.12);
  });
});

describe("plural gap filling", () => {
  it("adds the CLDR forms a language needs from its _other text", () => {
    const filled = fillPluralGaps({ units: { page_one: "{{count}} page", page_other: "{{count}} pages" } }, "fr-FR");
    expect(filled.units).toMatchObject({ page_many: "{{count}} pages" });
  });

  it("never overwrites a form the translation provides", () => {
    const filled = fillPluralGaps({ a_one: "1", a_many: "M", a_other: "O" }, "pt-BR");
    expect(filled.a_many).toBe("M");
  });

  it.each(["pt-BR", "es", "fr"])("uses the %s text, not English, for counts like 1 000 000", async (code) => {
    await setLanguage(code);
    const many = i18next.t("common:units.page", { count: 1_000_000 });
    const other = i18next.t("common:units.page", { count: 3 });
    expect(many).toBe(other.replace("3", "1000000"));
  });
});

describe("detectLanguage", () => {
  it("prefers the stored choice over the browser", () => {
    expect(detectLanguage({ storedLanguage: "en", preferredLanguages: ["pt-BR"] })).toBe("en");
  });

  it("matches browser tags exactly and then by base language", () => {
    expect(detectLanguage({ preferredLanguages: ["en-GB"] })).toBe("en");
    expect(detectLanguage({ preferredLanguages: ["pt-PT"] })).toBe("pt-BR");
  });

  it("matches the new languages and their regional variants", () => {
    expect(detectLanguage({ preferredLanguages: ["es-AR"] })).toBe("es");
    expect(detectLanguage({ preferredLanguages: ["fr-CA"] })).toBe("fr");
    expect(detectLanguage({ preferredLanguages: ["de-CH"] })).toBe("de");
  });

  it("falls back to English for languages without a translation", () => {
    expect(DEFAULT_LANGUAGE).toBe("en");
    expect(detectLanguage({ preferredLanguages: ["ja-JP"] })).toBe("en");
    expect(detectLanguage({ preferredLanguages: ["ja-JP", "pt-BR"] })).toBe("pt-BR");
    expect(detectLanguage({ storedLanguage: "not-a-language" })).toBe(DEFAULT_LANGUAGE);
    expect(detectLanguage()).toBe(DEFAULT_LANGUAGE);
  });
});

describe("language storage", () => {
  it("round-trips the selected language", () => {
    writeStoredLanguage("en");
    expect(readStoredLanguage()).toBe("en");
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("en");

    window.localStorage.clear();
    expect(readStoredLanguage()).toBeNull();
  });
});

describe("i18next instance", () => {
  it("translates keys for every supported language", async () => {
    for (const language of SUPPORTED_LANGUAGES) {
      await setLanguage(language.code);
      expect(i18next.t("common:actions.save")).not.toBe("common:actions.save");
      expect(i18next.t("settings:title")).not.toBe("settings:title");
    }
  });

  it("pluralizes with the requested language", async () => {
    await setLanguage("en");
    expect(i18next.t("common:units.page", { count: 1 })).toBe("1 page");
    expect(i18next.t("common:units.page", { count: 3 })).toBe("3 pages");

    await setLanguage("pt-BR");
    expect(i18next.t("common:units.page", { count: 1 })).toBe("1 página");
    expect(i18next.t("common:units.page", { count: 3 })).toBe("3 páginas");
  });

  it("interpolates values in every language", async () => {
    for (const language of SUPPORTED_LANGUAGES) {
      await setLanguage(language.code);
      expect(i18next.t("friends:list.title", { count: 2 })).toContain("2");
    }
  });
});

describe("release notes", () => {
  it("falls back to English when a note has no translation", () => {
    expect(localizedNote({ en: "Hello", "pt-BR": "Olá" }, "de")).toBe("Hello");
    expect(localizedNote({ en: "Hello", "pt-BR": "Olá", de: "Hallo" }, "de")).toBe("Hallo");
  });
});
