import toast from "react-hot-toast";
import { translate } from "../../../i18n";
import { showMetadataChanged } from "../catalog/undoToast";
import { patchOf } from "./model";
import type { Editor } from "./useEditor";

/**
 * Saves what changed: the data, then the covers. Answers where each file went: writing changes its hash.
 */
export async function saveEditor(editor: Editor): Promise<Map<string, string>> {
  const { changed, forms, before, covers, subjects } = editor;
  const hashes = new Map(changed.map((book) => [book.fileHash, book.fileHash]));
  const status = toast.loading(translate("library:metadata.saving"));
  const stop = window.api.onMetadataProgress(({ done, total }) => {
    if (total > 1) toast.loading(translate("library:metadata.savingCount", { done, total }), { id: status });
  });
  try {
    const result = await window.api.saveMetadata(changed.map((book) => ({
      fileHash: book.fileHash, patch: patchOf(before[book.fileHash]!, forms[book.fileHash]!, subjects),
    })));
    for (const item of result.items) hashes.set(item.from, item.fileHash);
    const warnings = result.items.flatMap((item) => item.warnings);

    for (const book of changed) {
      const cover = covers[book.fileHash];
      if (!cover) continue;
      const fileHash = hashes.get(book.fileHash)!;
      const answer = cover.kind === "web"
        ? await window.api.setThumbnailFromUrl(fileHash, cover.url, cover.mode)
        : await window.api.setThumbnail(fileHash, cover.path, cover.mode, cover.crop);
      if (answer.success) hashes.set(book.fileHash, answer.fileHash ?? fileHash);
      else warnings.unshift(`${forms[book.fileHash]!.title}: ${translate("library:metadata.coverFailed")}`);
    }
    toast.dismiss(status);
    showMetadataChanged(result.batchId, changed.length, warnings);
    return hashes;
  } catch (error) {
    toast.dismiss(status);
    throw error;
  } finally {
    stop();
  }
}
