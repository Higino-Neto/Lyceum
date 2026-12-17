import { useEffect, useRef } from "react";

export interface ReaderShortcutHandlers {
  closeTab: () => void;
  newTab: () => void;
  openFile: () => void;
  focusOmnibox: () => void;
  toggleSplit: () => void;
  cycleTab: (offset: number) => void;
  activateTabNumber: (key: string) => void;
  back: () => void;
  forward: () => void;
  toggleFocus: () => void;
  /** Ctrl+Shift+N: show or hide the Caderno beside the reader. */
  toggleNotebook: () => void;
  /** Returns true when Escape was used (focus mode was on). */
  escape: () => boolean;
}

type Shortcut = { key: string; shift?: boolean; alt?: boolean };

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * Browser-style keyboard shortcuts for the reading workspace. Keys pressed
 * inside reader iframes arrive through the main process (`reading-shortcut`
 * IPC); keys in the app document are handled here directly.
 */
export function useReaderShortcuts(enabled: boolean, handlers: ReaderShortcutHandlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    const run = ({ key, shift = false, alt = false }: Shortcut): boolean => {
      const h = handlersRef.current;
      if (alt) {
        if (key === "arrowleft") h.back();
        else if (key === "arrowright") h.forward();
        else if (/^[1-9]$/.test(key)) h.activateTabNumber(key);
        else return false;
        return true;
      }
      switch (key) {
        case "n":
          if (!shift) return false;
          h.toggleNotebook();
          return true;
        case "w": h.closeTab(); return true;
        case "t": h.newTab(); return true;
        case "o": h.openFile(); return true;
        case "l": h.focusOmnibox(); return true;
        case "\\": h.toggleSplit(); return true;
        case "tab": h.cycleTab(shift ? -1 : 1); return true;
        case "pageup": h.cycleTab(-1); return true;
        case "pagedown": h.cycleTab(1); return true;
        case "f11": h.toggleFocus(); return true;
        case "escape": return h.escape();
        // Ctrl+number opens an app section (see App.tsx).
        default: return false;
      }
    };

    const unsubscribe = window.api?.onReadingShortcut?.((data) => {
      run({ key: data.key, shift: data.shift, alt: data.alt });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      let shortcut: Shortcut | null = null;
      if (key === "f11" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        shortcut = { key };
      } else if (key === "escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // Inputs (the omnibox, dictionary search) use Escape themselves.
        if (isEditable(event.target)) return;
        shortcut = { key };
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && (key === "arrowleft" || key === "arrowright")) {
        if (isEditable(event.target)) return;
        shortcut = { key, alt: true };
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-9]$/.test(key)) {
        shortcut = { key, alt: true };
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        shortcut = { key, shift: event.shiftKey };
      }
      if (!shortcut) return;
      if (run(shortcut)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unsubscribe?.();
    };
  }, [enabled]);
}
