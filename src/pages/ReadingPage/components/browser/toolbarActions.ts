import type { ReactNode } from "react";

/**
 * One action of the reader toolbar. Pinned actions sit in the toolbar; all
 * of them are also in the "⋯" menu, where the reader pins or unpins them.
 */
export interface ToolbarAction {
  id: string;
  label: string;
  icon: ReactNode;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  /** Pinned until the reader changes it. */
  pinnedByDefault: boolean;
  /** Custom control in the toolbar (e.g. the zoom group). */
  inline?: ReactNode;
  /** Custom row in the menu (e.g. zoom − 100% +). */
  menuRow?: ReactNode;
}

const PINS_KEY = "lyceum:browser-toolbar-pins";

export function loadToolbarPins(key = PINS_KEY): Record<string, boolean> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, boolean> : {};
  } catch {
    return {};
  }
}

export function saveToolbarPins(pins: Record<string, boolean>, key = PINS_KEY) {
  try {
    localStorage.setItem(key, JSON.stringify(pins));
  } catch {
    // Preference only.
  }
}

export function isPinned(action: ToolbarAction, pins: Record<string, boolean>): boolean {
  return pins[action.id] ?? action.pinnedByDefault;
}
