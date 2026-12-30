/// <reference types="vitest/globals" />

// Testing Library, the DOM matchers and the Portuguese i18n setup only matter
// for suites that run in jsdom; pure Node suites skip loading them, which keeps
// the per-file start-up cost low. A Node suite that asserts on translated copy
// imports "./helpers/testLanguage" itself.
if (typeof window !== "undefined") {
  await import("@testing-library/jest-dom/vitest");
  await import("./helpers/testLanguage");
  const { cleanup, configure } = await import("@testing-library/react");

  // The full suite runs ~220 files in parallel; under that load an async UI
  // update can take longer than Testing Library's 1 s default for
  // findBy/waitFor, which made tests fail intermittently while passing alone.
  configure({ asyncUtilTimeout: 5000 });

  afterEach(() => {
    cleanup();
  });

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

export {};

// jsdom refuses to capture a pointer that only exists in a simulated event.
if (typeof Element !== "undefined") {
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
}
