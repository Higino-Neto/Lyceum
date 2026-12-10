import { FileUp, FolderCog, FolderSearch } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { useMobileApp } from "../../app/appContext";
import { BottomSheet } from "../../ui/BottomSheet";
import { ListItem } from "../../ui/components";

/** One entry point for adding books (replaces the duplicated "+" buttons). */
export function AddBooksSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { importer, navigate } = useMobileApp();
  return (
    <BottomSheet open={open} onClose={onClose} title={t("mobile:m3.library.addTitle")} closeLabel={t("mobile:m3.actions.close")} testId="add-books-sheet">
      <div className="m-list">
        <ListItem icon={FileUp} title={t("mobile:m3.library.addFiles")} subtitle={t("mobile:m3.library.addFilesHint")} onClick={() => { onClose(); void importer.pickFiles(); }} testId="add-files" />
        <ListItem icon={FolderSearch} title={t("mobile:m3.library.findOnDevice")} subtitle={t("mobile:m3.library.findOnDeviceHint")} onClick={() => { onClose(); navigate({ name: "sources" }); }} testId="find-on-device" />
        <ListItem icon={FolderCog} title={t("mobile:m3.library.manageFolders")} subtitle={t("mobile:m3.library.manageFoldersHint")} onClick={() => { onClose(); navigate({ name: "sources" }); }} />
      </div>
    </BottomSheet>
  );
}
