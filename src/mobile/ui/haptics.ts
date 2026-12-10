/**
 * Light haptic feedback through the Vibration API (Android WebView supports
 * it with the VIBRATE permission). Respects the user's setting and is a no-op
 * where vibration is unavailable.
 */
const PATTERNS = { selection: 6, light: 10, medium: 18, success: [10, 40, 14], warning: [20, 60, 20] } as const;
export type HapticKind = keyof typeof PATTERNS;

const STORAGE_KEY = "lyceum-mobile-haptics";

export function hapticsEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHapticsEnabled(enabled: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    /* ignore */
  }
}

export function haptic(kind: HapticKind = "light") {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function" || !hapticsEnabled()) return;
  try {
    navigator.vibrate(PATTERNS[kind] as number | number[]);
  } catch {
    /* ignore */
  }
}
