/**
 * Keyboard shortcuts of the reading browser, recognized in the main process
 * so they work even while a reader iframe or a live web page has focus.
 */
export interface ReaderKeyInput {
  type: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

export type ReaderInputAction =
  | { kind: "zoom"; action: "in" | "out" | "reset" }
  | { kind: "shortcut"; payload: { key: string; shift?: boolean; alt?: boolean } };

/** Ctrl/Cmd + "=", "+", "-", "0": zoom keys. */
export function zoomActionFor(input: ReaderKeyInput): ReaderInputAction | null {
  if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return null;
  const key = input.key.toLowerCase();
  if (key === "=" || key === "+") return { kind: "zoom", action: "in" };
  if (key === "-") return { kind: "zoom", action: "out" };
  if (key === "0" && !input.shift) return { kind: "zoom", action: "reset" };
  return null;
}

/**
 * Tab, history and focus-mode shortcuts forwarded to the reading workspace.
 * Alt+number switches reader tabs; Ctrl/Cmd+number opens an app section.
 */
export function readingShortcutFor(input: ReaderKeyInput, isFullScreen: boolean): ReaderInputAction | null {
  if (input.type !== "keyDown") return null;
  const key = input.key.toLowerCase();
  const plain = !input.control && !input.meta && !input.alt;

  if (plain && (key === "f11" || (key === "escape" && isFullScreen))) {
    return { kind: "shortcut", payload: { key, shift: input.shift } };
  }
  if (input.alt && !input.control && !input.meta && (key === "arrowleft" || key === "arrowright" || /^[1-9]$/.test(key))) {
    return { kind: "shortcut", payload: { key, alt: true } };
  }
  if ((!input.control && !input.meta) || input.alt) return null;

  const isTabShortcut =
    key === "w" ||
    key === "t" ||
    key === "l" ||
    key === "o" ||
    key === "\\" ||
    key === "tab" ||
    key === "pageup" ||
    key === "pagedown" ||
    (key === "n" && input.shift) ||
    /^[1-9]$/.test(key);
  return isTabShortcut ? { kind: "shortcut", payload: { key, shift: input.shift } } : null;
}
