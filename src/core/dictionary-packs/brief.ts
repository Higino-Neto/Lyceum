import { lookupInPack, lookupKeys, packKey, PACK_REPOSITORY, type PackEntry, type PackLookupResult, type PackQueryRunner } from "./index";

/** What a word means, short enough for a card. */
export interface WordBrief {
  /** The word as its dictionary has it. */
  word: string;
  /** Up to three translations, or the first definitions. */
  meanings: string[];
  ipa: string | null;
  pos: string | null;
  /** The language of the meanings. */
  language: string;
  /** What the dictionary says in English, when the meanings are translations. */
  english: string[];
}

export interface BriefRequest {
  word: string;
  lemma: string;
  lang: string;
}

/** Languages with definitions written in the language itself (build_definitions.py of the same repository). */
export const DEFINITION_LANGUAGES: readonly string[] = ["pt"];
export const DEFINITIONS_ID_PREFIX = "definitions-";
export const DEFINITIONS_URL = `https://github.com/${PACK_REPOSITORY}/releases/download/definitions-1`;

/** A dictionary the vocabulary can use for one of its languages. */
export interface VocabularyDictionary {
  /** To download it by. */
  id: string;
  lang: string;
  size: number;
  installed: boolean;
}

/** The dictionary that explains `lang` to who uses the app in `target`; null when there is none. */
export function dictionaryFor(lang: string, target: string, packLanguages: readonly string[]): { id: string; definitions: boolean } | null {
  if (lang !== target || lang === "en") return packLanguages.includes(lang) ? { id: `wiktionary-${lang}`, definitions: false } : null;
  return DEFINITION_LANGUAGES.includes(lang) ? { id: `${DEFINITIONS_ID_PREFIX}${lang}`, definitions: true } : null;
}

const MOST = 3;
const definitionsOf = (entry: PackEntry) => entry.senses.filter((sense) => !sense.formOf?.length).map(({ gloss }) => gloss.replace(/\s+/g, " ").trim()).filter(Boolean);

export function briefOf(result: PackLookupResult, target: string): WordBrief | null {
  if (!result.found) return null;
  const make = (entry: PackEntry, meanings: string[], language: string): WordBrief => ({
    word: entry.word, meanings: [...new Set(meanings)].slice(0, MOST), ipa: entry.ipa[0] ?? null, pos: entry.pos, language,
    english: language === "en" ? [] : definitionsOf(entry).slice(0, MOST),
  });
  if (result.lang !== target) {
    const translated = result.entries.find(({ translations }) => translations.length > 0);
    if (translated) return make(translated, translated.translations.map(({ word }) => word), target);
  }
  // The packs come from the English Wiktionary: without a translation, they still define the word in English.
  const defined = result.entries.find((entry) => definitionsOf(entry).length > 0);
  return defined ? make(defined, definitionsOf(defined), "en") : null;
}

const plain = (text: string) => text.toLowerCase().replace(/\([^)]*\)/g, " ");
const says = (gloss: string, word: string) => ` ${gloss.replace(/[^\p{L}\p{N}'-]+/gu, " ")} `.includes(` ${word.toLowerCase().replace(/^to /, "")} `);

/**
 * The translations of an entry, its main sense first. A pack links two
 * languages through English, and "venir" reaches Portuguese through every sense
 * of "come"; the definitions tell which English words, and in which order.
 */
async function orderedTranslations(run: PackQueryRunner, entry: PackEntry, target: string): Promise<string[] | null> {
  const rows = await run.all(
    "SELECT pos, lang, word, sense FROM trans WHERE key = ? AND lang IN (?, 'en') ORDER BY rowid LIMIT 600",
    [packKey(entry.word), target],
  );
  const samePos = rows.filter(({ pos }) => pos === entry.pos);
  const own = samePos.some(({ lang }) => lang === target) ? samePos : rows;
  const pivots = new Map<string, string[]>();
  for (const { lang, word, sense } of own) {
    if (lang === "en") pivots.set(String(sense), [...(pivots.get(String(sense)) ?? []), String(word)]);
  }
  const glosses = definitionsOf(entry).map(plain);
  const place = (sense: string) => {
    const at = glosses.findIndex((gloss) => (pivots.get(sense) ?? []).some((word) => says(gloss, word)));
    return at < 0 ? glosses.length : at;
  };
  const translated = own.filter(({ lang }) => lang === target)
    .map((row, order) => ({ word: String(row.word), at: target === "en" ? 0 : place(String(row.sense)), sense: String(row.sense), order }))
    .sort((left, right) => left.at - right.at || left.order - right.order);
  // A single translation, of a sense far from the main one, would teach the wrong word.
  if (translated.length === 1 && translated[0]!.at >= 2 && translated[0]!.at < glosses.length) return null;
  const decent = translated.filter(({ sense }) => !/orgasm|ejaculat|copulat|vulgar/i.test(sense));
  return (decent.length > 0 ? decent : translated).map(({ word }) => word);
}

/** Looks a word up as it was found, with its lemma as a hint. */
export async function briefInPack(run: PackQueryRunner, inflate: (bytes: Uint8Array) => Promise<string> | string, { word, lemma, lang }: BriefRequest, target: string): Promise<WordBrief | null> {
  let result = await lookupInPack(run, inflate, { word, lang, target, lemmaHint: lemma });
  // Participles the dictionary only has under their verb: "effondrée", "renversé".
  const verb = lang === "fr" && !result.found ? lemma.toLowerCase().replace(/ée?s?$/, "er").replace(/ie?s?$/, "ir") : lemma;
  if (verb !== lemma && verb !== lemma.toLowerCase()) result = await lookupInPack(run, inflate, { word: verb, lang, target });
  const brief = briefOf(result, target);
  if (!brief || lang === target || brief.language !== target) return brief;
  const entry = result.entries.find(({ translations }) => translations.length > 0)!;
  const ordered = await orderedTranslations(run, entry, target);
  if (!ordered) return { ...brief, meanings: brief.english, language: "en", english: [] };
  if (ordered.length === 0) return brief;
  // "noyer" is a walnut and to drown: one word of the other kind says that there is another.
  const other = result.entries.find(({ pos, translations }) => pos !== entry.pos && translations.length > 0);
  const another = other && (await orderedTranslations(run, other, target))?.find((word) => !ordered.includes(word));
  const meanings = [...new Set(ordered)];
  return { ...brief, meanings: another ? [...meanings.slice(0, MOST - 1), another] : meanings.slice(0, MOST) };
}

/** Looks a word up in the definitions written in its own language. */
export async function briefInDefinitions(run: PackQueryRunner, { word, lemma, lang }: BriefRequest): Promise<WordBrief | null> {
  const keys = [...new Set([packKey(lemma), ...lookupKeys(word, lang)])].filter(Boolean);
  const find = async (key: string) => (await run.all("SELECT word, pos, ipa, glosses FROM def WHERE key = ? ORDER BY id LIMIT 4", [key]))[0];
  let row: Record<string, unknown> | undefined;
  for (const key of keys) row ??= await find(key);
  for (const key of keys) {
    if (row) break;
    for (const form of await run.all("SELECT lemma FROM form WHERE key = ? LIMIT 8", [key])) row ??= await find(String(form.lemma));
  }
  if (!row) return null;
  const meanings = (JSON.parse(String(row.glosses)) as string[]).map((meaning) => meaning.replace(/[\s:;,.]+$/, "")).filter(Boolean);
  return { word: String(row.word), meanings: meanings.slice(0, MOST), ipa: row.ipa ? String(row.ipa) : null, pos: row.pos ? String(row.pos) : null, language: lang, english: [] };
}
