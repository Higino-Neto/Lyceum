import { useEffect, useRef } from "react";
import { isEditableTarget, isInsideOverlay } from "../../../utils/fileClipboardShortcuts";

/** What each combination does, such as "ctrl+a"; one without an action is left to whoever wants it. */
export type LibraryShortcuts = Record<string, (() => void) | undefined>;

export function comboOf(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string {
  return [(event.ctrlKey || event.metaKey) && "ctrl", event.altKey && "alt", event.shiftKey && "shift", event.key.toLowerCase()].filter(Boolean).join("+");
}

const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

/**
 * Shortcuts of the library, those of a file manager. They are taken before
 * the ones of the app, which would leave the books on Esc.
 */
export function useLibraryShortcuts(shortcuts: LibraryShortcuts) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event.target) || isInsideOverlay(event.target)) return;
      // Esc closes what is open over the page before anything else.
      if (event.key === "Escape" && document.querySelector("[role='menu'], [data-lyceum-floating]")) return;
      const run = latest.current[comboOf(event)];
      if (!run) return;
      event.preventDefault();
      run();
    };
    // The side buttons of the mouse.
    const onMouseUp = (event: MouseEvent) => {
      const run = event.button === MOUSE_BACK ? latest.current["alt+arrowleft"] : event.button === MOUSE_FORWARD ? latest.current["alt+arrowright"] : undefined;
      if (event.button !== MOUSE_BACK && event.button !== MOUSE_FORWARD) return;
      event.preventDefault();
      if (!isInsideOverlay(event.target)) run?.();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mouseup", onMouseUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mouseup", onMouseUp, true);
    };
  }, []);
}
