import { FolderOpen } from "lucide-react";
import { Tip } from "../../../../components/ui/Tip";
import { useTranslation } from "../../../../i18n";

export default function FolderTreeEmpty({ canAddSource, onAddSource }: { canAddSource: boolean; onAddSource: () => void }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center gap-3 px-3 py-6">
      <p className="cursor-default text-xs text-foreground-subtle">{t("library:folderTree.empty")}</p>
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
