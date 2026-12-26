import { useEffect, useRef } from "react";
import { isEditableTarget, isInsideOverlay } from "../../../utils/fileClipboardShortcuts";

interface SelectionShortcuts {
  /** Something is selected. */
  active: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  /** Left out where books cannot be changed. */
  onEdit?: () => void;
  onRemove: () => void;
}

/** Ctrl+A selects every book; Esc, F2 and Delete act on the selected ones. */
export function useSelectionShortcuts(shortcuts: SelectionShortcuts) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isEditableTarget(event.target) || isInsideOverlay(event.target)) return;
      const { active, onSelectAll, onClear, onEdit, onRemove } = latest.current;
      const command = event.ctrlKey || event.metaKey;
      const run = command
        ? event.key.toLowerCase() === "a" && !event.shiftKey ? onSelectAll : undefined
        : active ? { Escape: onClear, F2: onEdit, Delete: onRemove }[event.key] : undefined;
      if (!run) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
