import { detectLanguage } from "../../../core/language-learning/languages/detect";
import { getLanguageModule, normalizeLanguageCode } from "../../../core/language-learning/languages/registry";
import { isCapitalized, normalizeForm } from "../../../core/language-learning/languages/segmentation";
import type { AnalysisContext, SentenceTokenInput } from "../../../core/language-learning/languages/types";

/**
 * What a selection in a live web page is, for the vocabulary: one word (with
 * the lemma key the learning reader would file it under) or a phrase, which
 * is only translated. Uses the same language modules as the learning reader
 * so a word saved here lands on the same entry of the global vocabulary.
 */
export interface LiveWordTarget {
  kind: "word" | "phrase";
  /** Text as selected (the surface form for a word). */
  form: string;
  /** Lemma label (the form itself for phrases). */
  lemma: string;
  /** Vocabulary key: the lemma, lower-cased unless the language keeps case. */
  key: string;
  language: string;
}

/** Page language: the declared `lang`, else a guess from the text, else "und". */
export function guessLiveLanguage(declared: string | null | undefined, sample: string): string {
  const code = declared ? normalizeLanguageCode(declared) : "und";
  if (code !== "und") return code;
  return detectLanguage(sample)?.language ?? "und";
}

const SITE_LANGUAGE_KEY = "lyceum-web-live-language";

/** Language the reader picked for a site whose pages declare none (or a wrong one). */
export function loadSiteLanguage(url: string, storage: Pick<Storage, "getItem"> | null = safeStorage()): string | null {
  try {
    const map = JSON.parse(storage?.getItem(SITE_LANGUAGE_KEY) ?? "{}") as Record<string, unknown>;
    const value = map[new URL(url).origin];
    return typeof value === "string" && /^[a-z]{2,3}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveSiteLanguage(url: string, language: string | null, storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()): void {
  if (!storage) return;
  try {
    const map = JSON.parse(storage.getItem(SITE_LANGUAGE_KEY) ?? "{}") as Record<string, string>;
    const origin = new URL(url).origin;
    if (language && /^[a-z]{2,3}$/.test(language)) map[origin] = language;
    else delete map[origin];
    storage.setItem(SITE_LANGUAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function tokensOf(text: string, language: string): SentenceTokenInput[] {
  const module = getLanguageModule(language);
  const ranges = module.tokenize(text);
  return ranges.map(([start, end], index) => ({
    text: text.slice(start, end),
    lower: normalizeForm(text.slice(start, end)),
    index,
    trailing: text.slice(end, ranges[index + 1]?.[0] ?? text.length),
  }));
}

/** Attestation facts from the text around the selection (the page stands in for the "document"). */
function contextFrom(tokens: SentenceTokenInput[]): AnalysisContext {
  const attested = new Set<string>();
  const capitalizedInside = new Set<string>();
  const lowercase = new Set<string>();
  for (const token of tokens) {
    attested.add(token.lower);
    if (token.index > 0 && isCapitalized(token.text)) capitalizedInside.add(token.lower);
    if (!isCapitalized(token.text)) lowercase.add(token.lower);
  }
  return {
    attested: (form) => attested.has(form),
    attestedCapitalizedInside: (form) => capitalizedInside.has(form),
    attestedLowercase: (form) => lowercase.has(form),
  };
}

/**
 * Uses the dictionary's lemma (Wiktionary "form of": courait → courir) when
 * the language module could not lemmatize the word from so little text.
 */
export function withDictionaryLemma(target: LiveWordTarget, dictionaryLemma: string | null | undefined): LiveWordTarget {
  const lemma = dictionaryLemma?.trim();
  if (target.kind !== "word" || !lemma || lemma.length > 80) return target;
  if (normalizeForm(target.lemma) !== normalizeForm(target.form)) return target;
  if (normalizeForm(lemma) === normalizeForm(target.lemma)) return target;
  const module = getLanguageModule(target.language);
  return { ...target, lemma, key: module.caseSensitiveLemmas ? lemma : lemma.toLocaleLowerCase() };
}

export function resolveLiveWord(selected: string, sentence: string, context: string, language: string): LiveWordTarget {
  const text = selected.replace(/\s+/g, " ").trim();
  const module = getLanguageModule(language);
  let own = module.tokenize(text);
  // "L’éclatement", "d'abord", "qu’il": the elided article is not part of the word.
  while (own.length > 1 && /^\p{L}{1,3}['’]$/u.test(text.slice(own[0]![0], own[0]![1]))) own = own.slice(1);
  if (own.length !== 1) {
    return { kind: "phrase", form: text, lemma: text, key: normalizeForm(text), language };
  }
  const [start, end] = own[0]!;
  const form = text.slice(start, end);
  const lower = normalizeForm(form);

  const sentenceTokens = tokensOf(sentence || form, language);
  let index = sentenceTokens.findIndex((token) => token.lower === lower);
  const tokens = index >= 0 ? sentenceTokens : [{ text: form, lower, index: 0, trailing: "" }];
  if (index < 0) index = 0;

  const facts = contextFrom([...tokensOf(context, language), ...tokens]);
  const lemma = module.analyzeSentence(tokens, facts).tokens[index]?.lemma || lower;
  return {
    kind: "word",
    form,
    lemma,
    key: module.caseSensitiveLemmas ? lemma : lemma.toLocaleLowerCase(),
    language,
  };
}
