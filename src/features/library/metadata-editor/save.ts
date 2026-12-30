import toast from "react-hot-toast";
import { translate } from "../../../i18n";
import { showMetadataChanged } from "../catalog/undoToast";
import { fileHashOf } from "./openBooks";
import type { CoverChoice, Editor } from "./useEditor";

async function applyCover(fileHash: string, cover: CoverChoice, scope: "book" | "file"): Promise<{ success: boolean; fileHash?: string }> {
  if (cover.kind === "stored") return { success: false };
  if (cover.kind === "web") return window.api.setThumbnailFromUrl(fileHash, cover.url, cover.mode, scope);
  if (cover.kind === "own" && !cover.crop) return window.api.regenerateThumbnail(fileHash, scope);
  return window.api.setThumbnail(fileHash, cover.path, cover.mode, cover.crop, scope);
}

/**
 * Saves what changed: the data, then the covers and the names of the files. Answers where each file went: writing changes its hash.
 */
export async function saveEditor(editor: Editor): Promise<Map<string, string>> {
  const { changed, forms, covers } = editor;
  const hashes = new Map<string, string>();
  const now = (hash: string) => hashes.get(hash) ?? hash;
  const status = toast.loading(translate("library:metadata.saving"));
  const stop = window.api.onMetadataProgress(({ done, total }) => {
    if (total > 1) toast.loading(translate("library:metadata.savingCount", { done, total }), { id: status });
  });
  try {
    const result = await window.api.saveMetadata(changed.map(editor.changeOf)
      .filter(({ patch, attach }) => editor.general === null || Object.keys(patch).length > 0 || attach?.length));
    for (const item of result.items) hashes.set(item.from, item.fileHash);
    const warnings = result.items.flatMap((item) => item.warnings);

    for (const book of changed) {
      const cover = covers[book.fileHash];
      if (!cover) continue;
      const fileHash = now(fileHashOf(book));
      const answer = await applyCover(fileHash, cover, editor.isFile(book) ? "file" : "book");
      if (answer.success) hashes.set(fileHashOf(book), answer.fileHash ?? fileHash);
      else warnings.unshift(`${forms[book.fileHash]!.title}: ${translate("library:metadata.coverFailed")}`);
    }
    const renamed: { fileHash: string; name: string }[] = [];
    for (const book of changed.filter(editor.isRenamed)) {
      const fileHash = now(book.fileHash);
      const answer = await window.api.renameBookFile(fileHash, editor.nameOf(book));
      if (answer.success === false) warnings.unshift(answer.error);
      else renamed.push({ fileHash, name: editor.baseName(book) });
    }
    toast.dismiss(status);
    showMetadataChanged(result.batchId, editor.general ? 1 : changed.length, warnings, async (back) => {
      for (const { fileHash, name } of renamed) await window.api.renameBookFile(back.get(fileHash) ?? fileHash, name);
    });
    return hashes;
  } catch (error) {
    toast.dismiss(status);
    throw error;
  } finally {
    stop();
  }
}
