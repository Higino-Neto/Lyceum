/// <reference types="vitest/globals" />
import { i18next, setLanguage } from "../../i18n";
import { LANGUAGE_STORAGE_KEY } from "../../i18n/config";

/** The suite asserts on Portuguese copy, the language the app was written in. */
export const TEST_LANGUAGE = "pt-BR";

// Importing this module boots the shared i18next instance and pins every test
// to Portuguese with no persisted preference, so assertions on user facing
// copy stay deterministic. jsdom suites get it from the setup file; a Node
// suite that asserts on translated copy imports it explicitly.
beforeEach(async () => {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  }
  if (i18next.language !== TEST_LANGUAGE) {
    await setLanguage(TEST_LANGUAGE);
  }
});
