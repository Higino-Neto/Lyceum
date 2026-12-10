import { detectLanguage } from "../../../core/language-learning/languages/detect";

/** BCP 47 "undetermined": the language of a book nobody declared and the text does not reveal. */
export const UNDETERMINED_LANGUAGE = "und";

/** Language of a text sample from its function words and script, or undefined when unsure. */
export function detectTextLanguage(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return detectLanguage(text.slice(0, 60_000))?.language ?? undefined;
}

/** First declared language, else the detected one, else "und". Never a locale default. */
export function resolveBookLanguage(declared: Array<string | null | undefined>, textSample?: string): string {
  for (const value of declared) {
    const clean = value?.trim();
    if (clean && clean.toLowerCase() !== UNDETERMINED_LANGUAGE) return clean;
  }
  return detectTextLanguage(textSample) ?? UNDETERMINED_LANGUAGE;
}
