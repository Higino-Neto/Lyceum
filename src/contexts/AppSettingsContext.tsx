import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { NAVIGATION_ROUTES, type NavigationRouteId } from "../navigation/routes";
import { applySelectionMotion } from "../features/selection/tokens";
import {
  ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  isAccentColorId,
  type AccentColorId,
} from "../theme/palettes";
import {
  APP_SETTINGS_STORAGE_KEY,
  DEFAULT_APP_THEME,
  applyThemeToDocument,
  getSystemTheme,
  isAppTheme,
  resolveEffectiveTheme,
  type AppTheme,
  type EffectiveTheme,
} from "../theme/appearance";
import {
  browserHardwareGuess,
  isPerformanceMode,
  resolveEconomyMode,
  setEconomyModeFlag,
  type HardwareProfile,
  type PerformanceMode,
} from "../lib/performanceProfile";

// Kept as public re-exports for existing consumers (settings UI, tests).
export { ACCENT_COLORS };
export type { AccentColorId, AppTheme, EffectiveTheme };

/** Features that stay off until turned on in Settings → Beta features. */
export type ConverterChoice = "next" | "classic";
export type BetaFeature = "googleDrive" | "kindleEmail" | "kindleMarks" | "loggedBooks" | "pdfBuilder";

/** What opens the books that are not PDFs: as pages, or in the older EPUB reader. */
export type BookReader = "pages" | "epub";

export interface AppSettings {
  theme: AppTheme;
  accentColor: AccentColorId;
  copyYesterdayReadings: boolean;
  autoHideEnabled: boolean;
  autoHideOverlay: boolean;
  showSubfolderBooks: boolean;
  unifiedLibraryView: boolean;
  /** Engine of the conversions; the classic one stays as a way back. */
  converter: ConverterChoice;
  betaFeatures: Record<BetaFeature, boolean>;
  bookReader: BookReader;
  reducedEffects: boolean;
  /** Soft fade-in of the text selection highlight in the readers. */
  selectionAnimation: boolean;
  performanceMode: PerformanceMode;
  hotkeysEnabled: boolean;
  hotkeysCustomized: boolean;
  hotkeyBindings: Partial<Record<NavigationRouteId, string>>;
  weeklyBackupEnabled: boolean;
  backupDocuments: boolean;
  backupCategories: boolean;
  legacyFolderGridEnabled: boolean;
  /** Under a new name since it is off unless asked for: the old one was saved as on for everybody. */
  showContinueReading: boolean;
}

interface AppSettingsContextValue {
  settings: AppSettings;
  effectiveTheme: EffectiveTheme;
  /** Economy mode in effect (setting, or "auto" on modest hardware). */
  economyMode: boolean;
  /** Visual effects reduced by the user or by economy mode. */
  effectiveReducedEffects: boolean;
  hardware: HardwareProfile | null;
  setPerformanceMode: (mode: PerformanceMode) => void;
  setTheme: (theme: AppTheme) => void;
  setAccentColor: (accentColor: AccentColorId) => void;
  setCopyYesterdayReadings: (value: boolean) => void;
  setAutoHideEnabled: (value: boolean) => void;
  setAutoHideOverlay: (value: boolean) => void;
  setShowSubfolderBooks: (value: boolean) => void;
  setUnifiedLibraryView: (value: boolean) => void;
  setConverter: (value: ConverterChoice) => void;
  setBetaFeature: (feature: BetaFeature, value: boolean) => void;
  setBookReader: (value: BookReader) => void;
  setReducedEffects: (value: boolean) => void;
  setSelectionAnimation: (value: boolean) => void;
  /** Selection animation in effect (setting on and effects not reduced). */
  effectiveSelectionAnimation: boolean;
  setHotkeysEnabled: (value: boolean) => void;
  setHotkeyBinding: (routeId: NavigationRouteId, key: string) => void;
  resetHotkeyBindings: () => void;
  setWeeklyBackupEnabled: (value: boolean) => void;
  setBackupSelection: (key: "backupDocuments" | "backupCategories", value: boolean) => void;
  setLegacyFolderGridEnabled: (value: boolean) => void;
  setShowContinueReading: (value: boolean) => void;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: DEFAULT_APP_THEME,
  accentColor: DEFAULT_ACCENT_COLOR,
  copyYesterdayReadings: false,
  autoHideEnabled: false,
  autoHideOverlay: false,
  showSubfolderBooks: true,
  unifiedLibraryView: false,
  converter: "next",
  betaFeatures: { googleDrive: false, kindleEmail: false, kindleMarks: false, loggedBooks: false, pdfBuilder: false },
  bookReader: "pages",
  reducedEffects: false,
  selectionAnimation: true,
  performanceMode: "auto",
  hotkeysEnabled: true,
  hotkeysCustomized: false,
  hotkeyBindings: {},
  weeklyBackupEnabled: true,
  backupDocuments: true,
  backupCategories: true,
  // Deprecated folder grid + "New folder / Add book" bar; slated for removal, off by default.
  legacyFolderGridEnabled: false,
  showContinueReading: false,
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

const LEGACY_AUTO_HIDE_KEY = "lyceum_auto_hide";
const LEGACY_AUTO_HIDE_OVERLAY_KEY = "lyceum_auto_hide_overlay";

function loadLegacyAutoHideSettings(): { autoHideEnabled: boolean; autoHideOverlay: boolean } {
  try {
    const autoHide = localStorage.getItem(LEGACY_AUTO_HIDE_KEY);
    const autoHideOverlay = localStorage.getItem(LEGACY_AUTO_HIDE_OVERLAY_KEY);
    return {
      autoHideEnabled: autoHide === "true",
      autoHideOverlay: autoHideOverlay === "true",
    };
  } catch {
    return {
      autoHideEnabled: false,
      autoHideOverlay: false,
    };
  }
}

function loadSettings(): AppSettings {
  try {
    const stored = localStorage.getItem(APP_SETTINGS_STORAGE_KEY);
    const legacy = loadLegacyAutoHideSettings();

    if (!stored) {
      return {
        ...DEFAULT_SETTINGS,
        autoHideEnabled: legacy.autoHideEnabled,
        autoHideOverlay: legacy.autoHideOverlay,
      };
    }

    const parsed = JSON.parse(stored) as Partial<AppSettings>;
    return {
      theme: isAppTheme(parsed.theme) ? parsed.theme : DEFAULT_SETTINGS.theme,
      accentColor: isAccentColorId(parsed.accentColor)
        ? parsed.accentColor
        : DEFAULT_SETTINGS.accentColor,
      copyYesterdayReadings: parsed.copyYesterdayReadings ?? DEFAULT_SETTINGS.copyYesterdayReadings,
      autoHideEnabled: parsed.autoHideEnabled ?? legacy.autoHideEnabled,
      autoHideOverlay: parsed.autoHideOverlay ?? legacy.autoHideOverlay,
      showSubfolderBooks: parsed.showSubfolderBooks ?? DEFAULT_SETTINGS.showSubfolderBooks,
      unifiedLibraryView: parsed.unifiedLibraryView ?? DEFAULT_SETTINGS.unifiedLibraryView,
      converter: parsed.converter === "classic" ? "classic" : "next",
      betaFeatures: { ...DEFAULT_SETTINGS.betaFeatures, ...parsed.betaFeatures },
      bookReader: parsed.bookReader === "epub" ? "epub" : "pages",
      reducedEffects: parsed.reducedEffects ?? DEFAULT_SETTINGS.reducedEffects,
      selectionAnimation: typeof parsed.selectionAnimation === "boolean" ? parsed.selectionAnimation : DEFAULT_SETTINGS.selectionAnimation,
      performanceMode: isPerformanceMode(parsed.performanceMode) ? parsed.performanceMode : DEFAULT_SETTINGS.performanceMode,
      hotkeysEnabled: parsed.hotkeysEnabled ?? DEFAULT_SETTINGS.hotkeysEnabled,
      hotkeysCustomized: parsed.hotkeysCustomized ?? DEFAULT_SETTINGS.hotkeysCustomized,
      // Drop bindings for routes that no longer exist (e.g. the old register screen).
      hotkeyBindings: Object.fromEntries(
        Object.entries(parsed.hotkeyBindings ?? DEFAULT_SETTINGS.hotkeyBindings).filter(([routeId]) =>
          NAVIGATION_ROUTES.some((route) => route.id === routeId),
        ),
      ),
      weeklyBackupEnabled: parsed.weeklyBackupEnabled ?? DEFAULT_SETTINGS.weeklyBackupEnabled,
      backupDocuments: parsed.backupDocuments ?? DEFAULT_SETTINGS.backupDocuments,
      backupCategories: parsed.backupCategories ?? DEFAULT_SETTINGS.backupCategories,
      legacyFolderGridEnabled: (parsed as Partial<typeof DEFAULT_SETTINGS>).legacyFolderGridEnabled ?? DEFAULT_SETTINGS.legacyFolderGridEnabled,
      showContinueReading: (parsed as Partial<typeof DEFAULT_SETTINGS>).showContinueReading ?? DEFAULT_SETTINGS.showContinueReading,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch (error) {
    console.warn("Failed to save app settings:", error);
  }
}

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [systemTheme, setSystemTheme] = useState<EffectiveTheme>(getSystemTheme);
  const effectiveTheme = resolveEffectiveTheme(settings.theme, systemTheme);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const handleChange = () => setSystemTheme(getSystemTheme());

    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    applyThemeToDocument(
      effectiveTheme,
      settings.theme,
      settings.accentColor,
    );
  }, [effectiveTheme, settings.accentColor, settings.theme]);

  const [hardware, setHardware] = useState<HardwareProfile | null>(() =>
    typeof navigator === "undefined" ? null : browserHardwareGuess(),
  );
  useEffect(() => {
    let cancelled = false;
    void window.api?.getHardwareProfile?.()
      .then((profile) => {
        if (!cancelled && profile) setHardware(profile);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const economyMode = resolveEconomyMode(settings.performanceMode, hardware);
  const effectiveReducedEffects = settings.reducedEffects || economyMode;

  useEffect(() => {
    setEconomyModeFlag(economyMode);
    void window.api?.setEconomyMode?.(economyMode)?.catch?.(() => undefined);
  }, [economyMode]);

  useEffect(() => {
    document.documentElement.dataset.reducedEffects = effectiveReducedEffects
      ? "true"
      : "false";
  }, [effectiveReducedEffects]);

  // Before the tabs of the last session are opened again: as pages, books are
  // not converted to EPUB first.
  useLayoutEffect(() => {
    void window.api?.enablePageReader?.(settings.bookReader === "pages")?.catch?.(() => undefined);
  }, [settings.bookReader]);

  const effectiveSelectionAnimation = settings.selectionAnimation && !effectiveReducedEffects;
  useEffect(() => {
    applySelectionMotion(document.documentElement, effectiveSelectionAnimation);
  }, [effectiveSelectionAnimation]);

  const value = useMemo<AppSettingsContextValue>(
    () => ({
      settings,
      effectiveTheme,
      economyMode,
      effectiveReducedEffects,
      effectiveSelectionAnimation,
      hardware,
      setTheme: (theme) =>
        setSettings((current) => ({
          ...current,
          theme,
        })),
      setAccentColor: (accentColor) =>
        setSettings((current) => ({
          ...current,
          accentColor,
        })),
      setCopyYesterdayReadings: (value) =>
        setSettings((current) => ({
          ...current,
          copyYesterdayReadings: value,
        })),
      setAutoHideEnabled: (value) =>
        setSettings((current) => ({
          ...current,
          autoHideEnabled: value,
        })),
      setAutoHideOverlay: (value) =>
        setSettings((current) => ({
          ...current,
          autoHideOverlay: value,
        })),
      setShowSubfolderBooks: (value) =>
        setSettings((current) => ({
          ...current,
          showSubfolderBooks: value,
        })),
      setUnifiedLibraryView: (value) =>
        setSettings((current) => ({
          ...current,
          unifiedLibraryView: value,
        })),
      setConverter: (value) =>
        setSettings((current) => ({ ...current, converter: value })),
      setBetaFeature: (feature, value) =>
        setSettings((current) => ({ ...current, betaFeatures: { ...current.betaFeatures, [feature]: value } })),
      setBookReader: (value) =>
        setSettings((current) => ({ ...current, bookReader: value })),
      setReducedEffects: (value) =>
        setSettings((current) => ({
          ...current,
          reducedEffects: value,
        })),
      setSelectionAnimation: (value) =>
        setSettings((current) => ({ ...current, selectionAnimation: value })),
      setPerformanceMode: (mode) =>
        setSettings((current) => ({ ...current, performanceMode: mode })),
      setHotkeysEnabled: (value) =>
        setSettings((current) => ({ ...current, hotkeysEnabled: value })),
      setHotkeyBinding: (routeId, key) =>
        setSettings((current) => {
          const hotkeyBindings = Object.fromEntries(
            Object.entries(current.hotkeyBindings).filter(
              ([id, assignedKey]) => id === routeId || assignedKey !== key,
            ),
          );
          return {
            ...current,
            hotkeysCustomized: true,
            hotkeyBindings: { ...hotkeyBindings, [routeId]: key },
          };
        }),
      resetHotkeyBindings: () =>
        setSettings((current) => ({
          ...current,
          hotkeysCustomized: false,
          hotkeyBindings: {},
        })),
      setWeeklyBackupEnabled: (value) =>
        setSettings((current) => ({ ...current, weeklyBackupEnabled: value })),
      setBackupSelection: (key, value) =>
        setSettings((current) => ({ ...current, [key]: value })),
      setLegacyFolderGridEnabled: (value) =>
        setSettings((current) => ({ ...current, legacyFolderGridEnabled: value })),
      setShowContinueReading: (value) =>
        setSettings((current) => ({ ...current, showContinueReading: value })),
    }),
    [economyMode, effectiveReducedEffects, effectiveSelectionAnimation, effectiveTheme, hardware, settings],
  );

  return (
    <AppSettingsContext.Provider value={value}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings() {
  const context = useContext(AppSettingsContext);
  if (!context) {
    throw new Error("useAppSettings must be used within AppSettingsProvider");
  }
  return context;
}
