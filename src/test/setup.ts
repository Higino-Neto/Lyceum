/// <reference types="vitest/globals" />
import "@testing-library/jest-dom";
import { cleanup, configure } from "@testing-library/react";
import { i18next, setLanguage } from "../i18n";
import { LANGUAGE_STORAGE_KEY } from "../i18n/config";

/** The suite asserts on Portuguese copy, the language the app was written in. */
const TEST_LANGUAGE = "pt-BR";

// The full suite runs ~190 files in parallel; under that load an async UI
// update can take longer than Testing Library's 1 s default for findBy/waitFor,
// which made tests fail intermittently while passing alone.
configure({ asyncUtilTimeout: 5000 });

// Importing the i18n module boots the shared i18next instance. Tests always run
// in Portuguese with no persisted preference so assertions on user
// facing copy stay deterministic.
beforeEach(async () => {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  }
  if (i18next.language !== TEST_LANGUAGE) {
    await setLanguage(TEST_LANGUAGE);
  }
});

afterEach(() => {
  if (typeof window !== "undefined") {
    cleanup();
  }
});

if (typeof window !== "undefined") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}
