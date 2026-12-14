/**
 * Google Translate through its public web endpoint (the one the Chrome
 * translate extension uses; no key). Text leaves the device, so callers only
 * reach it when the user keeps Google translation enabled in settings.
 */

export interface GoogleDictionaryGroup {
  /** Part of speech as Google labels it ("noun", "verb"…), in the UI language. */
  pos: string;
  terms: string[];
}

export interface GoogleDefinitionGroup {
  pos: string;
  glosses: string[];
}

export interface GoogleTranslation {
  text: string;
  /** Language Google detected (or the one requested). */
  source: string;
  target: string;
  /** Word translations grouped by part of speech (single words only). */
  dictionary: GoogleDictionaryGroup[];
  /** Monolingual definitions in the source language (single words only). */
  definitions: GoogleDefinitionGroup[];
  /** Romanization of the source, when Google offers it (ja, ru, zh…). */
  transliteration?: string;
}

export const GOOGLE_TRANSLATE_MAX_LENGTH = 5000;
const ENDPOINT = "https://translate.googleapis.com/translate_a/single";

/** Google codes for languages Lyceum names differently. */
function googleCode(code: string): string {
  const value = code.trim().toLowerCase();
  if (!value || value === "und" || value === "auto") return "auto";
  if (value === "zh" || value === "zh-cn" || value === "zh-hans") return "zh-CN";
  if (value === "zh-tw" || value === "zh-hant") return "zh-TW";
  if (value === "he") return "iw";
  return value.split(/[-_]/)[0] ?? value;
}

function lyceumCode(code: string | undefined, fallback: string): string {
  if (!code) return fallback;
  if (code === "iw") return "he";
  return code.toLowerCase().split(/[-_]/)[0] || fallback;
}

export function buildGoogleTranslateUrl(text: string, source: string, target: string, uiLanguage = target): string {
  const params = new URLSearchParams({ client: "gtx", sl: googleCode(source), tl: googleCode(target), hl: googleCode(uiLanguage), dj: "1", ie: "UTF-8", oe: "UTF-8" });
  for (const part of ["t", "bd", "md", "rm"]) params.append("dt", part);
  params.set("q", text);
  return `${ENDPOINT}?${params.toString()}`;
}

/** Link to the full Google Translate site with the same text and languages. */
export function googleTranslateWebUrl(text: string, source: string, target: string): string {
  const params = new URLSearchParams({ sl: googleCode(source), tl: googleCode(target), text, op: "translate" });
  return `https://translate.google.com/?${params.toString()}`;
}

interface RawResponse {
  sentences?: Array<{ trans?: string; orig?: string; src_translit?: string }>;
  src?: string;
  dict?: Array<{ pos?: string; terms?: string[] }>;
  definitions?: Array<{ pos?: string; entry?: Array<{ gloss?: string }> }>;
}

export function parseGoogleTranslateResponse(payload: unknown, source: string, target: string): GoogleTranslation {
  const raw = (payload && typeof payload === "object" ? payload : {}) as RawResponse;
  const sentences = Array.isArray(raw.sentences) ? raw.sentences : [];
  const text = sentences.map((sentence) => (typeof sentence.trans === "string" ? sentence.trans : "")).join("").trim();
  if (!text) throw new Error("EMPTY_TRANSLATION");
  const transliteration = sentences.map((sentence) => sentence.src_translit ?? "").join("").trim();
  const dictionary = (Array.isArray(raw.dict) ? raw.dict : [])
    .map((group) => ({ pos: String(group.pos ?? ""), terms: (group.terms ?? []).filter((term): term is string => typeof term === "string").slice(0, 8) }))
    .filter((group) => group.terms.length > 0);
  const definitions = (Array.isArray(raw.definitions) ? raw.definitions : [])
    .map((group) => ({ pos: String(group.pos ?? ""), glosses: (group.entry ?? []).map((entry) => entry.gloss ?? "").filter(Boolean).slice(0, 3) }))
    .filter((group) => group.glosses.length > 0);
  return {
    text,
    source: lyceumCode(raw.src, googleCode(source) === "auto" ? "und" : source),
    target,
    dictionary,
    definitions,
    ...(transliteration ? { transliteration } : {}),
  };
}

export async function translateWithGoogle(
  text: string,
  source: string,
  target: string,
  fetchImpl: typeof fetch = fetch,
  uiLanguage = target,
): Promise<GoogleTranslation> {
  const query = text.trim().slice(0, GOOGLE_TRANSLATE_MAX_LENGTH);
  if (!query) throw new Error("EMPTY_TEXT");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(buildGoogleTranslateUrl(query, source, target, uiLanguage), { signal: controller.signal });
    if (response.status === 429) throw new Error("RATE_LIMITED");
    if (!response.ok) throw new Error(`HTTP_${response.status}`);
    return parseGoogleTranslateResponse(await response.json(), source, target);
  } finally {
    clearTimeout(timeout);
  }
}

/** Languages offered in the Google panel (Google codes Lyceum also understands). */
export const GOOGLE_LANGUAGES = [
  "pt", "en", "fr", "es", "de", "it", "nl", "sv", "da", "no", "fi", "pl", "cs", "ro", "hu", "el", "tr",
  "ru", "uk", "ar", "he", "hi", "ja", "zh", "ko", "id", "vi", "th", "la",
] as const;
