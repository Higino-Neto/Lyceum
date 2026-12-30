import { FolderDown, FolderOpen } from "lucide-react";
import { Tip } from "../../../../components/ui/Tip";
import { useTranslation } from "../../../../i18n";

/** Under the library's own folder, while it has no others: where books go, and the way to use another folder. */
export default function FolderTreeEmpty({ canAddSource, onAddSource, onAddBooks }: { canAddSource: boolean; onAddSource: () => void; onAddBooks?: () => void }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center gap-3 px-3 py-3">
      {onAddBooks && (
        <button
          type="button"
          onClick={onAddBooks}
          title={t("library:welcome.dropHint")}
          className="flex w-full cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed border-border-strong px-3 py-5 text-xs text-foreground-muted transition-colors hover:border-primary hover:bg-primary-muted hover:text-foreground"
        >
          <FolderDown size={20} strokeWidth={1.5} aria-hidden />
          {t("library:welcome.drop")}
        </button>
      )}
      {canAddSource && (
        <Tip content={t("library:welcome.step1Body")}>
          <button
            type="button"
            onClick={onAddSource}
            className="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border-strong px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            <FolderOpen size={14} />
            {t("library:folderTree.addSourceFolder")}
          </button>
        </Tip>
      )}
    </div>
  );
}
