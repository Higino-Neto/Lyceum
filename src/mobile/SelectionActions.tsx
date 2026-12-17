import { useState, type ReactNode } from "react";
import { CheckCheck, Folder, FolderInput, Heart, Trash2, X } from "lucide-react";
import { useTranslation } from "../i18n";
import MobileSheet from "./MobileSheet";

interface SelectionActionsProps {
  count: number;
  total: number;
  folders: Array<{ id: string; label: string }>;
  onSelectAll: () => void;
  onExit: () => void;
  onFavorite: () => void;
  onMove: (folderId?: string) => void;
  onDelete: () => void;
}

/** Selection mode of the library: a bar on top to leave or select all, the actions within thumb reach. */
export function SelectionActions({ count, total, folders, onSelectAll, onExit, onFavorite, onMove, onDelete }: SelectionActionsProps) {
  const { t } = useTranslation();
  const [moving, setMoving] = useState(false);
  return (
    <>
      <div className="fixed inset-x-0 top-0 z-40 mx-auto flex max-w-[480px] items-center gap-2 border-b border-border bg-overlay px-2 pb-2 pt-[max(8px,env(safe-area-inset-top))]">
        <button type="button" onClick={onExit} aria-label={t("mobile:library.exitSelection")} className="grid h-12 w-12 place-items-center rounded-full active:bg-surface-muted"><X size={22} /></button>
        <p className="min-w-0 flex-1 text-base font-semibold tabular-nums" aria-live="polite">{t("mobile:library.selectedCount", { count })}</p>
        <button type="button" onClick={onSelectAll} disabled={count >= total} aria-label={t("common:actions.selectAll")} className="grid h-12 w-12 place-items-center rounded-full text-primary active:bg-surface-muted disabled:opacity-40"><CheckCheck size={22} /></button>
      </div>
      <div className="fixed inset-x-3 bottom-[calc(84px+env(safe-area-inset-bottom))] z-40 mx-auto grid max-w-[456px] grid-cols-3 gap-1 rounded-3xl border border-border-strong bg-overlay p-2 shadow-2xl shadow-shadow">
        <Action icon={<Heart size={22} />} label={t("mobile:library.favorite")} disabled={!count} onClick={onFavorite} />
        <Action icon={<FolderInput size={22} />} label={t("mobile:library.move")} disabled={!count} onClick={() => setMoving(true)} />
        <Action icon={<Trash2 size={22} />} label={t("common:actions.delete")} danger disabled={!count} onClick={onDelete} />
      </div>
      <MobileSheet open={moving} title={t("mobile:library.moveSelectedAriaLabel")} onClose={() => setMoving(false)} closeLabel={t("common:actions.close")}>
        <div className="grid gap-1 pb-2">
          {[{ id: "", label: t("mobile:library.libraryOption") }, ...folders].map((folder) => (
            <button key={folder.id} type="button" onClick={() => { setMoving(false); onMove(folder.id || undefined); }} className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-left text-sm active:bg-surface-muted">
              <Folder size={18} className="shrink-0 text-primary" />
              <span className="min-w-0 truncate">{folder.label}</span>
            </button>
          ))}
        </div>
      </MobileSheet>
    </>
  );
}

function Action({ icon, label, onClick, disabled, danger }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 active:bg-surface-muted disabled:opacity-40 ${danger ? "text-destructive" : "text-foreground"}`}>
      {icon}
      <span className="max-w-full truncate text-xs font-semibold">{label}</span>
    </button>
  );
}
