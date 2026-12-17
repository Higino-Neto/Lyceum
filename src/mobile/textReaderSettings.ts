import type { TranslationKey } from "../i18n";

export type ReaderTheme = "paper" | "dark" | "sepia" | "eink";

export type FontFamily = "georgia" | "serif" | "sans" | "opendyslexic";
export type MarginLevel = "compact" | "medium" | "wide";

/** Space around the text in CSS pixels, on the page itself (not inside the book's columns). */
export const MARGIN_SPACE: Record<MarginLevel, { x: number; y: number }> = {
  compact: { x: 2, y: 0 },
  medium: { x: 20, y: 10 },
  wide: { x: 48, y: 28 },
};

export const MARGIN_LABELS: Record<MarginLevel, TranslationKey> = {
  compact: "mobile:reader.margins.compact",
  medium: "mobile:reader.margins.medium",
  wide: "mobile:reader.margins.wide",
};

export interface ReaderSettings {
  paginated: boolean;
  theme: ReaderTheme;
  fontSize: number;
  lineHeight: number;
  fontFamily: FontFamily;
  marginLevel: MarginLevel;
  letterSpacing: number;
  paragraphSpacing: number;
  textIndent: number;
  fontWeight: number;
  wordSpacing: number;
}

export const FONT_MAP: Record<FontFamily, string> = {
  georgia: "Georgia, 'Times New Roman', serif",
  serif: "'Iowan Old Style', Palatino, 'Book Antiqua', Georgia, serif",
  sans: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif",
  opendyslexic: "'OpenDyslexic', 'Comic Sans MS', 'Trebuchet MS', sans-serif",
};

export const FONT_LABELS: Record<FontFamily, TranslationKey> = {
  georgia: "mobile:reader.fonts.georgia",
  serif: "mobile:reader.fonts.serif",
  sans: "mobile:reader.fonts.sans",
  opendyslexic: "mobile:reader.fonts.opendyslexic",
};

export const THEME_LABELS: Record<ReaderTheme, TranslationKey> = {
  paper: "mobile:reader.themes.paper",
  dark: "mobile:reader.themes.dark",
  sepia: "mobile:reader.themes.sepia",
  eink: "mobile:reader.eink",
};

export const THEME_COLORS: Record<ReaderTheme, { background: string; foreground: string; accent: string; border: string }> = {
  paper: { background: "#f7f3ea", foreground: "#18181b", accent: "#047857", border: "#e7e0d2" },
  dark: { background: "#09090b", foreground: "#e4e4e7", accent: "#4ade80", border: "#27272a" },
  sepia: { background: "#efe2c7", foreground: "#292524", accent: "#8a4b12", border: "#d6c9b0" },
  // Like an e-ink panel with a soft front light: grey paper, charcoal ink, no colour.
  eink: { background: "#e4e2db", foreground: "#2b2b29", accent: "#2b2b29", border: "#c9c6bd" },
};

/** Surface tone of a theme, for selection colours. */
export const themeSurface = (theme: ReaderTheme) => (theme === "dark" || theme === "sepia" ? theme : "light");

const SETTINGS_STORAGE_KEY = "lyceum_mobile_reader_settings";

export function loadSettings(): ReaderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReaderSettings>;
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch {
    // ignore corrupt settings
  }
  return { ...DEFAULT_SETTINGS };
}

export function persistSettings(settings: ReaderSettings) {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // storage full or unavailable
  }
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  paginated: true,
  theme: "paper",
  fontSize: 100,
  lineHeight: 1.55,
  fontFamily: "georgia",
  marginLevel: "medium",
  letterSpacing: 0,
  paragraphSpacing: 1,
  textIndent: 0,
  fontWeight: 0,
  wordSpacing: 0,
};
