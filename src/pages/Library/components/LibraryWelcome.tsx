import { useState } from "react";
import { BookOpen, FilePlus2, FolderDown, FolderOpen, FolderSearch, LibraryBig, NotebookPen } from "lucide-react";
import toast from "react-hot-toast";
import WelcomePanel, { WelcomeAction, WelcomeFormats } from "../../../components/ui/WelcomePanel";
import { useTranslation } from "../../../i18n";
import SourceFolderSuggestionsDialog from "./folder-tree/SourceFolderSuggestionsDialog";

/** First screen of a library with no books: drop books in the folder of the library, or use another folder. */
export default function LibraryWelcome({ onAddFiles, onAdded }: { onAddFiles: () => void; onAdded: () => Promise<void> }) {
  const { t } = useTranslation();
  const [searching, setSearching] = useState(false);

  const addFolder = async () => {
    const picked = await window.api.selectFolder();
    if (picked.canceled || !picked.filePaths[0]) return;
    const result = await window.api.addSourceFolder(picked.filePaths[0]);
    if (!result.success) {
      toast.error(result.error || t("library:folderTree.toasts.sourceFailed"));
      return;
    }
    toast.success(t("library:folderTree.toasts.sourceAdded"));
    await onAdded();
  };

  return (
    <>
      <WelcomePanel
        icon={<LibraryBig size={28} strokeWidth={1.75} />}
        title={t("library:welcome.title")}
        main={(
          <button
            type="button"
            onClick={onAddFiles}
            title={t("library:welcome.dropHint")}
            className="group mt-6 flex w-full max-w-lg cursor-pointer flex-col items-center gap-3 rounded-md border-2 border-dashed border-primary-border bg-primary-muted/40 px-6 py-9 transition-colors hover:border-primary hover:bg-primary-muted"
          >
            <FolderDown size={36} strokeWidth={1.5} className="text-primary" aria-hidden />
            <span className="text-base font-semibold text-foreground">{t("library:welcome.drop")}</span>
            <span className="text-sm text-primary group-hover:underline">{t("library:welcome.choose")}</span>
          </button>
        )}
        actions={(
          <>
            <WelcomeAction icon={<FolderOpen size={16} />} onClick={() => void addFolder()}>{t("library:welcome.linkFolder")}</WelcomeAction>
            {typeof window.api?.suggestSourceFolders === "function" && (
              <WelcomeAction icon={<FolderSearch size={16} />} onClick={() => setSearching(true)}>{t("library:welcome.find")}</WelcomeAction>
            )}
          </>
        )}
        steps={[
          { icon: <FilePlus2 size={16} />, title: t("library:welcome.addFiles"), body: t("library:welcome.dropHint") },
          { icon: <BookOpen size={16} />, title: t("library:welcome.step2"), body: t("library:welcome.step2Body") },
          { icon: <NotebookPen size={16} />, title: t("library:welcome.step3"), body: t("library:welcome.step3Body") },
        ]}
        footer={<WelcomeFormats label={t("conversion:welcome.formats")} formats={["EPUB", "PDF", "MOBI", "AZW3", "DOCX", "CBZ", "FB2"]} />}
      />
      <SourceFolderSuggestionsDialog open={searching} onClose={() => setSearching(false)} onAdded={onAdded} />
    </>
  );
}
