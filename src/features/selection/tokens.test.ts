// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { resolveThemeTokens } from "../../theme/tokens";
import {
  SELECTION_MOTION_ATTRIBUTE,
  SEPIA_SELECTION,
  applySelectionMotion,
  buildSelectionCss,
  currentAccentColor,
  resolveSelectionColor,
} from "./tokens";

describe("selection tokens", () => {
  it("uses the app selection token for light/dark and amber on sepia", () => {
    expect(resolveSelectionColor("dark", "blue")).toBe(resolveThemeTokens("dark", "blue").selection);
    expect(resolveSelectionColor("light", "green")).toBe(resolveThemeTokens("light", "green").selection);
    expect(resolveSelectionColor("sepia", "blue")).toBe(SEPIA_SELECTION);
    // unknown accents fall back to the default palette instead of producing invalid CSS
    expect(resolveSelectionColor("dark", "nope")).toBe(resolveThemeTokens("dark", "green").selection);
  });

  it("builds injectable CSS for isolated documents", () => {
    const css = buildSelectionCss({ surface: "dark", accentColor: "green" });
    const color = resolveSelectionColor("dark", "green");
    expect(css).toContain(`::selection { background-color: ${color}; }`);
    expect(css).toContain(":root { --lyceum-selection-bg:");
    expect(css).toContain("--lyceum-selection-fade: 120ms");
    const scoped = buildSelectionCss({ surface: "sepia", scope: ".reader", motion: false });
    expect(scoped).toContain(".reader ::selection");
    expect(scoped).toContain(".reader { --lyceum-selection-bg");
    expect(scoped).toContain("--lyceum-selection-fade: 0ms");
  });

  it("reads the applied accent and reflects the motion preference", () => {
    const root = document.createElement("html");
    expect(currentAccentColor(root)).toBeUndefined();
    root.dataset.accentColor = "violet";
    expect(currentAccentColor(root)).toBe("violet");
    applySelectionMotion(root, false);
    expect(root.getAttribute(SELECTION_MOTION_ATTRIBUTE)).toBe("off");
    applySelectionMotion(root, true);
    expect(root.getAttribute(SELECTION_MOTION_ATTRIBUTE)).toBe("on");
  });
});

describe("buildSelectionCss important", () => {
  it("overrides the document's own selection rules when asked", () => {
    const css = buildSelectionCss({ surface: "light", important: true });
    expect(css).toMatch(/::selection \{ background-color: [^;]+ !important; color: inherit !important; \}/);
    expect(buildSelectionCss({ surface: "light" })).not.toContain("!important");
  });
});
