import toast from "react-hot-toast";
import { Undo2 } from "lucide-react";
import { translate } from "../../../i18n";

/** Says how many books changed, with the way back next to it. `onUndone` hears where each file went. */
export function showMetadataChanged(batchId: string, count: number, warnings: string[], onUndone?: (hashes: ReadonlyMap<string, string>) => Promise<void>): void {
  if (count === 0) return;
  toast.success((current) => (
    <span className="flex items-center gap-3">
      <span>
        {translate("library:catalog.changed", { count })}
        {warnings.length > 0 && <span className="block text-xs text-foreground-muted">{warnings[0]}</span>}
      </span>
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-primary hover:bg-surface-muted"
        onClick={() => {
          toast.dismiss(current.id);
          void window.api.undoMetadata(batchId)
            .then(async (result) => {
              await onUndone?.(new Map(result.items.map((item) => [item.from, item.fileHash])));
              return result;
            })
            .then((result) => toast.success(translate("library:catalog.undone", { count: result.items.length })))
            .catch(() => toast.error(translate("library:catalog.failed")));
        }}
      >
        <Undo2 size={13} />
        {translate("library:catalog.undo")}
      </button>
    </span>
  ), { duration: 10_000 });
}
