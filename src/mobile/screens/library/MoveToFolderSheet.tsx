import { Folder, FolderPlus, Inbox } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "../../../i18n";
import { useMobileApp } from "../../app/appContext";
import { createFolder } from "../../storage";
import { BottomSheet } from "../../ui/BottomSheet";
import { Button, ListItem } from "../../ui/components";

export function MoveToFolderSheet({ open, onClose, bookIds }: { open: boolean; onClose: () => void; bookIds: string[] }) {
  const { t } = useTranslation();
  const { state, setState, moveBooks } = useMobileApp();
  const [name, setName] = useState("");
  const move = (folderId?: string) => { moveBooks(bookIds, folderId); onClose(); };
  return (
    <BottomSheet open={open} onClose={onClose} title={t("mobile:m3.library.moveTitle", { count: bookIds.length })} closeLabel={t("mobile:m3.actions.close")}>
      <div className="m-list">
        <ListItem icon={Inbox} title={t("mobile:m3.library.noFolder")} onClick={() => move(undefined)} />
        {state.folders.map((folder) => <ListItem key={folder.id} icon={Folder} title={folder.name} onClick={() => move(folder.id)} />)}
      </div>
      <form className="mt-4 flex gap-2" onSubmit={(event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        const folder = createFolder(trimmed);
        setState((current) => ({ ...current, folders: [...current.folders, folder] }));
        setName("");
        move(folder.id);
      }}>
        <input className="mobile-field flex-1" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("mobile:m3.library.newFolder")} aria-label={t("mobile:m3.library.newFolder")} />
        <Button type="submit" variant="tonal" icon={FolderPlus} disabled={!name.trim()}>{t("mobile:m3.actions.create")}</Button>
      </form>
    </BottomSheet>
  );
}
