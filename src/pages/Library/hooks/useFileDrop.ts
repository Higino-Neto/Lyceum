import { useCallback, useRef, useState, type DragEvent } from "react";

interface FileDropOptions {
  /** Off while a book of the library itself is being dragged, or where nothing can be added. */
  enabled: boolean;
  onFiles: (paths: string[]) => void;
}

/** Books dragged in from the file manager. */
export function useFileDrop({ enabled, onFiles }: FileDropOptions) {
  const [over, setOver] = useState(false);
  // Entering a child fires a leave on its parent: count them.
  const depth = useRef(0);
  const accepts = useCallback((event: DragEvent) => enabled && event.dataTransfer.types.includes("Files"), [enabled]);

  return {
    over: over && enabled,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        if (!accepts(event)) return;
        depth.current += 1;
        setOver(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (!accepts(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      },
      onDragOver: (event: DragEvent) => {
        if (!accepts(event) || event.defaultPrevented) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDrop: (event: DragEvent) => {
        depth.current = 0;
        setOver(false);
        if (!accepts(event) || event.defaultPrevented) return;
        event.preventDefault();
        const paths = Array.from(event.dataTransfer.files, (file) => window.api.getPathForFile(file)).filter(Boolean);
        if (paths.length > 0) onFiles(paths);
      },
    },
  };
}
