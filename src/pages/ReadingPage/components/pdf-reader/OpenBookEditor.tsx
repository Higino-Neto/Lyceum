import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTabContext } from "../../../../contexts/TabContext";
import type { ReadingPlace } from "../../../../features/library/metadata-editor/AboutBook";
import MetadataEditor from "../../../../features/library/metadata-editor/MetadataEditor";
import type { DocumentRecord } from "../../../../types/LibraryTypes";

/** The metadata editor for the book that is open, with where it was left and what was marked. */
export default function OpenBookEditor({ fileHash, place, onClose }: { fileHash: string; place: ReadingPlace; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { updateBookFile } = useTabContext();
  const { data: book } = useQuery({
    queryKey: ["books", "open", fileHash],
    queryFn: async () => ((await window.api.getDocuments()) as DocumentRecord[]).find((item) => item.fileHash === fileHash) ?? null,
    // The editor reads the book once: an old copy would undo what changed since.
    gcTime: 0,
  });
  const onSaved = async (hashes: ReadonlyMap<string, string>) => {
    const now = hashes.get(fileHash) ?? fileHash;
    const saved = ((await window.api.getDocuments()) as DocumentRecord[]).find((item) => item.fileHash === now);
    if (saved) updateBookFile(fileHash, { fileName: saved.title, filePath: saved.filePath });
    await queryClient.invalidateQueries({ queryKey: ["books"] });
  };
  return <MetadataEditor open={Boolean(book)} books={book ? [book] : []} place={place} onClose={onClose} onSaved={(hashes) => void onSaved(hashes)} />;
}
