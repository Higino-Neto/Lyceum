import enAuth from "./en/auth.json";
import enDialogs from "./en/dialogs.json";
import enLibrary from "./en/library.json";
import enReading from "./en/reading.json";
import enCommon from "./en/common.json";
import enConversion from "./en/conversion.json";
import enEpub from "./en/epub.json";
import enPdf from "./en/pdf.json";
import enMobile from "./en/mobile.json";
import enDashboard from "./en/dashboard.json";
import enFriends from "./en/friends.json";
import enNavigation from "./en/navigation.json";
import enSettings from "./en/settings.json";
import enTabs from "./en/tabs.json";
import enLearning from "./en/learning.json";
import enSync from "./en/sync.json";
import enNotes from "./en/notes.json";

/**
 * One entry per namespace (one JSON file per feature area).
 * `en` is the reference shape: every other language must provide exactly the
 * same namespaces and keys, or the assignment below fails to type-check.
 */
const en = {
  common: enCommon,
  conversion: enConversion,
  epub: enEpub,
  pdf: enPdf,
  mobile: enMobile,
  auth: enAuth,
  dashboard: enDashboard,
  dialogs: enDialogs,
  library: enLibrary,
  reading: enReading,
  navigation: enNavigation,
  tabs: enTabs,
  settings: enSettings,
  friends: enFriends,
  learning: enLearning,
  sync: enSync,
  notes: enNotes,
};

/** Flat `namespace -> keys` map used for type checking `t()` calls. */
export type TranslationResources = typeof en;

/**
 * English ships inside the main bundle: it is the fallback for every other
 * language. The other languages are loaded on demand by `./loaders.ts`.
 */
export const englishResources: TranslationResources = en;

export const NAMESPACE_KEYS = Object.keys(en) as Array<keyof TranslationResources>;
