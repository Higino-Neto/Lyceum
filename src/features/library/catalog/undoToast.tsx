import toast from "react-hot-toast";
import { Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { translate } from "../../../i18n";

/** Says what was done, with the way back next to it. */
function showUndo(message: ReactNode, onUndo: () => Promise<unknown>): void {
  toast.success((current) => (
    <span className="flex items-center gap-3">
      <span>{message}</span>
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-primary hover:bg-surface-muted"
        onClick={() => {
          toast.dismiss(current.id);
          void onUndo().catch(() => toast.error(translate("library:catalog.failed")));
        }}
      >
        <Undo2 size={13} />
        {translate("library:catalog.undo")}
      </button>
    </span>
  ), { duration: 10_000 });
}

/** Says how many books changed. `onUndone` hears where each file went. */
export function showMetadataChanged(batchId: string, count: number, warnings: string[], onUndone?: (hashes: ReadonlyMap<string, string>) => Promise<void>): void {
  if (count === 0) return;
  showUndo((
    <>
      {translate("library:catalog.changed", { count })}
      {warnings.length > 0 && <span className="block text-xs text-foreground-muted">{warnings[0]}</span>}
    </>
  ), async () => {
    const result = await window.api.undoMetadata(batchId);
    await onUndone?.(new Map(result.items.map((item) => [item.from, item.fileHash])));
    toast.success(translate("library:catalog.undone", { count: result.items.length }));
  });
}

/** Books that were joined or separated. */
export function showUndoJoin(message: string, undoId: string, onUndone: () => void | Promise<void>): void {
  showUndo(message, async () => {
    if (await window.api.undoJoin(undoId)) await onUndone();
    else toast.error(translate("library:toasts.undoJoinFailed"));
  });
}
