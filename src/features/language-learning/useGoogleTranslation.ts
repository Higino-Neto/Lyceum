import { useEffect, useState } from "react";
import { getLearningBridge } from "../../platform";
import type { GoogleTranslation } from "./googleTranslate";
import { loadLearningSettings } from "./settings";

export type GoogleTranslationState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; result: GoogleTranslation }
  | { status: "error"; offline: boolean };

const cache = new Map<string, GoogleTranslation>();
const CACHE_LIMIT = 300;

export async function requestGoogleTranslation(text: string, source: string, target: string, uiLanguage?: string): Promise<GoogleTranslation> {
  const key = `${source}|${target}|${text}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const bridge = getLearningBridge();
  if (!bridge?.languageLearningTranslateGoogle) throw new Error("UNAVAILABLE");
  const response = await bridge.languageLearningTranslateGoogle(text, source, target, uiLanguage);
  if (!response.success) throw new Error("error" in response ? response.error : "UNKNOWN");
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, response.result);
  return response.result;
}

export function isGoogleTranslationAvailable(): boolean {
  return typeof getLearningBridge()?.languageLearningTranslateGoogle === "function";
}

/** Google is on in the learning settings and this platform can reach it. */
export function googleTranslateEnabled(): boolean {
  return isGoogleTranslationAvailable() && loadLearningSettings("en").googleTranslate;
}

/** Translates `text` with Google whenever the inputs change; `attempt` retries. */
export function useGoogleTranslation(
  text: string | null,
  source: string,
  target: string,
  enabled: boolean,
  uiLanguage?: string,
  attempt = 0,
): GoogleTranslationState {
  const [state, setState] = useState<GoogleTranslationState>({ status: "idle" });
  useEffect(() => {
    const query = text?.trim();
    if (!query || !enabled) {
      setState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    // Typing in the panel must not fire one request per key.
    const timer = window.setTimeout(() => {
      requestGoogleTranslation(query, source, target, uiLanguage)
        .then((result) => { if (!cancelled) setState({ status: "ok", result }); })
        .catch(() => { if (!cancelled) setState({ status: "error", offline: typeof navigator !== "undefined" && navigator.onLine === false }); });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [attempt, enabled, source, target, text, uiLanguage]);
  return state;
}
