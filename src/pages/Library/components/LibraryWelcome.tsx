import { useState } from "react";
import { BookOpen, FilePlus2, FolderOpen, FolderSearch, LibraryBig, NotebookPen } from "lucide-react";
import toast from "react-hot-toast";
import WelcomePanel, { WelcomeAction, WelcomeFormats } from "../../../components/ui/WelcomePanel";
import { useTranslation } from "../../../i18n";
import SourceFolderSuggestionsDialog from "./folder-tree/SourceFolderSuggestionsDialog";

/** First screen of a library with no books: point at a folder, find books, or add files. */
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
        actions={(
          <>
            <WelcomeAction primary icon={<FolderOpen size={16} />} onClick={() => void addFolder()}>{t("library:folderTree.addSourceFolder")}</WelcomeAction>
            {typeof window.api?.suggestSourceFolders === "function" && (
              <WelcomeAction icon={<FolderSearch size={16} />} onClick={() => setSearching(true)}>{t("library:welcome.find")}</WelcomeAction>
            )}
            <WelcomeAction icon={<FilePlus2 size={16} />} onClick={onAddFiles}>{t("library:welcome.addFiles")}</WelcomeAction>
          </>
        )}
        steps={[
          { icon: <FolderOpen size={16} />, title: t("library:welcome.step1"), body: t("library:welcome.step1Body") },
          { icon: <BookOpen size={16} />, title: t("library:welcome.step2"), body: t("library:welcome.step2Body") },
          { icon: <NotebookPen size={16} />, title: t("library:welcome.step3"), body: t("library:welcome.step3Body") },
        ]}
        footer={<WelcomeFormats label={t("conversion:welcome.formats")} formats={["EPUB", "PDF", "MOBI", "AZW3", "DOCX", "CBZ", "FB2", "TXT"]} />}
      />
      <SourceFolderSuggestionsDialog open={searching} onClose={() => setSearching(false)} onAdded={onAdded} />
    </>
  );
}
