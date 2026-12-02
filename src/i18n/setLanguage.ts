import i18next from "i18next";

import { DEFAULT_NAMESPACE, isSupportedLanguage } from "./config";
import { loadLanguageResources } from "./loaders";
import { NAMESPACE_KEYS } from "./resources";

/**
 * Makes sure a language's strings are in i18next before switching to it.
 * Non-English languages are separate chunks (see `./loaders.ts`).
 */
export async function ensureLanguageLoaded(code: string): Promise<void> {
  if (!isSupportedLanguage(code) || i18next.hasResourceBundle(code, DEFAULT_NAMESPACE)) return;
  const resources = await loadLanguageResources(code);
  for (const namespace of NAMESPACE_KEYS) {
    i18next.addResourceBundle(code, namespace, resources[namespace], true, true);
  }
}

/** Switches the UI language, loading its strings first when needed. */
export async function setLanguage(code: string): Promise<void> {
  if (!isSupportedLanguage(code)) return;
  await ensureLanguageLoaded(code);
  await i18next.changeLanguage(code);
}
