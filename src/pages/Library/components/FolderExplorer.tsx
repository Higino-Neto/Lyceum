import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
} from "lucide-react";
import { useMemo } from "react";
import { FolderInfo } from "../../../types/LibraryTypes";
import {
  getFolderBreadcrumbs,
  getParentFolderPath,
} from "../utils";
import { useTranslation } from "../../../i18n";

interface FolderPathBarProps {
  folders: FolderInfo[];
  selectedFolder: string | null;
  onFolderSelect: (folderPath: string | null) => void;
  /** Left out where there is no place to go back to, or forward. */
  onBack?: () => void;
  onForward?: () => void;
}

const STEP_BUTTON = "flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

export function FolderPathBar({
  folders,
  selectedFolder,
  onFolderSelect,
  onBack,
  onForward,
}: FolderPathBarProps) {
  const breadcrumbs = useMemo(
    () => getFolderBreadcrumbs(folders, selectedFolder),
    [folders, selectedFolder],
  );
  const { t } = useTranslation();
  const parentPath = useMemo(
    () => getParentFolderPath(folders, selectedFolder),
    [folders, selectedFolder],
  );

  return (
    <nav
      aria-label={t("library:folderTree.path")}
      className="flex min-w-0 items-center gap-0.5 text-xs"
    >
      <button type="button" onClick={onBack} disabled={!onBack} className={STEP_BUTTON} title={`${t("library:details.back")} (Alt+←)`} aria-label={t("library:details.back")}>
        <ArrowLeft size={15} />
      </button>
      <button type="button" onClick={onForward} disabled={!onForward} className={STEP_BUTTON} title={`${t("library:details.forward")} (Alt+→)`} aria-label={t("library:details.forward")}>
        <ArrowRight size={15} />
      </button>
      <button
        type="button"
        onClick={() => onFolderSelect(parentPath)}
        disabled={!selectedFolder}
        className={`${STEP_BUTTON} mr-1`}
        title={`${t("library:folderTree.upOneLevel")} (Alt+↑)`}
        aria-label={t("library:folderTree.upOneLevel")}
      >
        <ArrowUp size={15} />
      </button>
      {breadcrumbs.map((crumb, index) => {
        const isLast = index === breadcrumbs.length - 1;
        return (
          <div key={`${crumb.path ?? "root"}-${index}`} className="flex min-w-0 items-center">
            {index > 0 && <ChevronRight size={12} className="mx-0.5 shrink-0 text-foreground-subtle" />}
            <button
              type="button"
              onClick={() => onFolderSelect(crumb.path)}
              disabled={isLast}
              aria-current={isLast ? "page" : undefined}
              className={`min-w-0 truncate rounded-sm px-1.5 py-1 text-left transition-colors ${
                isLast
                  ? "cursor-default font-medium text-foreground"
                  : "cursor-pointer text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
              }`}
              title={crumb.label}
            >
              {crumb.label}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
