import { useMemo, useState } from "react";
import { Check, Download, Folder, FolderSearch, Loader2, Search } from "lucide-react";
import { useTranslation } from "../../i18n";
import MobileSheet from "../MobileSheet";
import { normalizeSearch, rankFolders, type FoundFolder } from "./folderSearch";

interface FolderPickerProps {
  open: boolean;
  /** Null while the phone is being searched. */
  folders: FoundFolder[] | null;
  downloadPath?: string;
  onAdd: (folders: FoundFolder[]) => void;
  onSystemPicker: () => void;
  onClose: () => void;
}

/** Every folder on the phone that holds books, searchable; several can be added at once. */
export default function FolderPicker({ open, folders, downloadPath, onAdd, onSystemPicker, onClose }: FolderPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const shown = useMemo(() => rankFolders(folders ?? [], normalizeSearch(query)), [folders, query]);
  const picked = (folders ?? []).filter((folder) => chosen.has(folder.path));
  const toggle = (path: string) => setChosen((current) => {
    const next = new Set(current);
    if (!next.delete(path)) next.add(path);
    return next;
  });

  return (
    <MobileSheet
      open={open}
      size="full"
      title={t("mobile:m3.sources.addTitle")}
      onClose={onClose}
      closeLabel={t("common:actions.close")}
      footer={(
        <div className="flex gap-2">
          <button type="button" onClick={onSystemPicker} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-surface-muted px-3 text-sm font-semibold"><FolderSearch size={18} />{t("mobile:m3.sources.pickFolder")}</button>
          <button type="button" disabled={!picked.length} onClick={() => onAdd(picked)} className="min-h-12 flex-1 rounded-2xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-40">{t("common:actions.add")}{picked.length > 1 ? ` (${picked.length})` : ""}</button>
        </div>
      )}
    >
      <div className="sticky top-0 z-10 bg-surface pb-3">
        <div className="relative">
          <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-foreground-subtle" aria-hidden />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("mobile:m3.sources.searchFolders")} aria-label={t("mobile:m3.sources.searchFolders")} className="mobile-field !pl-11" />
        </div>
      </div>
      {!folders && <div className="grid min-h-40 place-items-center text-foreground-subtle"><Loader2 size={24} className="animate-spin" aria-label={t("mobile:m3.sources.scanning")} /></div>}
      {folders && shown.length === 0 && <p className="py-12 text-center text-sm text-foreground-subtle">{t("mobile:m3.sources.noFolderFound")}</p>}
      <div className="grid gap-1 pb-2">
        {shown.map((folder) => {
          const selected = chosen.has(folder.path);
          const Icon = folder.path === downloadPath ? Download : Folder;
          return (
            <button key={folder.path} type="button" aria-pressed={selected} onClick={() => toggle(folder.path)} className={`flex min-h-16 items-center gap-3 rounded-2xl border px-3 text-left ${selected ? "border-primary bg-primary-muted" : "border-transparent active:bg-surface-muted"}`}>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-muted text-primary"><Icon size={20} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{folder.name}</span>
                <span className="block truncate text-xs text-foreground-subtle">{t("mobile:m3.sources.bookCount", { count: folder.total })}{folder.trail ? ` · ${folder.trail}` : ""}</span>
              </span>
              {selected && <Check size={20} className="shrink-0 text-primary" aria-hidden />}
            </button>
          );
        })}
      </div>
    </MobileSheet>
  );
}
