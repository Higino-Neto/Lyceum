import { useTranslation } from "../../../i18n";
import type { MobileLibraryFolder, MobileSourceFolder } from "../../types";
import { BottomSheet } from "../../ui/BottomSheet";
import { Button, Chip, SegmentedControl } from "../../ui/components";

export interface LibraryFilters {
  format: "all" | "pdf" | "epub" | "txt";
  sort: "recent" | "title" | "added" | "progress";
  folderId?: string;
  sourceFolderId?: string;
}

/** Plain-language filters: format, order, folder and where the book came from. */
export function FilterSheet({ open, onClose, filters, onChange, folders, sources }: { open: boolean; onClose: () => void; filters: LibraryFilters; onChange: (filters: LibraryFilters) => void; folders: MobileLibraryFolder[]; sources: MobileSourceFolder[] }) {
  const { t } = useTranslation();
  const set = (patch: Partial<LibraryFilters>) => onChange({ ...filters, ...patch });
  return (
    <BottomSheet open={open} onClose={onClose} title={t("mobile:m3.library.filters")} closeLabel={t("mobile:m3.actions.close")}
      footer={<div className="flex gap-2"><Button variant="outline" onClick={() => onChange({ format: "all", sort: filters.sort })}>{t("mobile:m3.actions.clear")}</Button><Button block onClick={onClose}>{t("mobile:m3.actions.done")}</Button></div>}>
      <p className="m-overline mb-2 mt-1">{t("mobile:m3.library.format")}</p>
      <SegmentedControl label={t("mobile:m3.library.format")} value={filters.format} onChange={(format) => set({ format })} options={[
        { value: "all", label: t("mobile:m3.library.formatAll") }, { value: "pdf", label: "PDF" }, { value: "epub", label: "EPUB" }, { value: "txt", label: "TXT" },
      ]} />
      <p className="m-overline mb-2 mt-6">{t("mobile:m3.library.sortBy")}</p>
      <div className="flex flex-wrap gap-2">
        {(["recent", "title", "added", "progress"] as const).map((sort) => <Chip key={sort} selected={filters.sort === sort} onClick={() => set({ sort })}>{t(`mobile:m3.library.sort.${sort}`)}</Chip>)}
      </div>
      {folders.length > 0 && <>
        <p className="m-overline mb-2 mt-6">{t("mobile:m3.library.folder")}</p>
        <div className="flex flex-wrap gap-2">
          <Chip selected={!filters.folderId} onClick={() => set({ folderId: undefined })}>{t("mobile:m3.library.anyFolder")}</Chip>
          {folders.map((folder) => <Chip key={folder.id} selected={filters.folderId === folder.id} onClick={() => set({ folderId: folder.id })}>{folder.name}</Chip>)}
        </div>
      </>}
      {sources.length > 0 && <>
        <p className="m-overline mb-2 mt-6">{t("mobile:m3.library.origin")}</p>
        <div className="flex flex-wrap gap-2">
          <Chip selected={!filters.sourceFolderId} onClick={() => set({ sourceFolderId: undefined })}>{t("mobile:m3.library.anyOrigin")}</Chip>
          {sources.map((source) => <Chip key={source.id} selected={filters.sourceFolderId === source.id} onClick={() => set({ sourceFolderId: source.id })}>{source.name}</Chip>)}
        </div>
      </>}
    </BottomSheet>
  );
}
