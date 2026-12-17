import { useQuery } from "@tanstack/react-query";
import { BookOpen, Eye, Folder } from "lucide-react";
import { useTranslation } from "../../../i18n";
import type { FolderInfo, LibrarySection } from "../../../types/LibraryTypes";

interface EmptyFolderProps {
  section: LibrarySection;
  folderPath: string | null;
  folders: FolderInfo[];
  onFolderSelect: (path: string) => void;
  onShowAll: () => void;
}

/**
 * A folder with nothing to list says why: its books are hidden by the reading
 * status filters, or they are one level down, in the folders offered here.
 */
export default function EmptyFolder({ section, folderPath, folders, onFolderSelect, onShowAll }: EmptyFolderProps) {
  const { t } = useTranslation();
  const { data: hidden = 0 } = useQuery({
    queryKey: ["books", "hidden-in-folder", section, folderPath],
    queryFn: async () => (await window.api.listBooks({ section, search: "", sort: "title", fileType: "all", folderPath, includeSubfolders: false, limit: 1, offset: 0 })).total as number,
  });

  return (
    <div className="flex flex-col items-center gap-4 py-16">
      <BookOpen size={22} className="text-foreground-subtle" aria-hidden />
      {hidden > 0 ? (
        <button type="button" onClick={onShowAll} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border-strong px-4 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted">
          <Eye size={15} aria-hidden />
          {t("library:list.showHidden", { count: hidden })}
        </button>
      ) : folders.length > 0 ? (
        <div className="flex max-w-2xl flex-wrap justify-center gap-2">
          {folders.map((folder) => (
            <button key={folder.path} type="button" onClick={() => onFolderSelect(folder.path)} className="inline-flex h-9 max-w-64 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm text-foreground transition-colors hover:border-border-strong hover:bg-surface-muted">
              <Folder size={15} className="shrink-0 text-foreground-subtle" aria-hidden />
              <span className="truncate">{folder.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-foreground-subtle">{t("library:list.empty")}</p>
      )}
    </div>
  );
}
