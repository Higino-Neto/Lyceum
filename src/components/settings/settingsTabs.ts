export type SettingsTabId =
  | "general"
  | "appearance"
  | "library"
  | "devices"
  | "dictionaries"
  | "hotkeys"
  | "account"
  | "friends"
  | "backup"
  | "updates"
  | "plugins";

export type SettingsGroupId = "options" | "account" | "system";

/** Tabs in navigation order, grouped like Obsidian's settings sidebar. */
export const SETTINGS_GROUPS: Array<{ id: SettingsGroupId; tabs: SettingsTabId[] }> = [
  { id: "options", tabs: ["general", "appearance", "library", "devices", "dictionaries", "hotkeys"] },
  { id: "account", tabs: ["account", "friends"] },
  { id: "system", tabs: ["backup", "updates", "plugins"] },
];

export const SETTINGS_TAB_ID_LIST: SettingsTabId[] = SETTINGS_GROUPS.flatMap((group) => group.tabs);

/** Tabs that were merged into others; old links and stored selections still land somewhere sensible. */
const LEGACY_TAB_ALIASES: Record<string, SettingsTabId> = {
  zoom: "appearance",
  performance: "appearance",
  beta: "plugins",
};

export function resolveSettingsTabId(value: unknown): SettingsTabId | null {
  if (typeof value !== "string") return null;
  if ((SETTINGS_TAB_ID_LIST as string[]).includes(value)) return value as SettingsTabId;
  return LEGACY_TAB_ALIASES[value] ?? null;
}
