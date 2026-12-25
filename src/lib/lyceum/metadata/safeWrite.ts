/** Writes metadata into a book file so that nothing can be lost: copy, write, read back, undo when it does not match. */
import fs from "node:fs";
import path from "node:path";
import { splitPeople } from "../../../core/library/valueLists";
import { fieldsStoredInFile } from "./capabilities";
import {
  readBookMetadataFromFileStrict,
  writeBookMetadataToFile,
  type EditableBookMetadata,
  type FileMetadataUpdateResult,
} from "./fileMetadata";

export interface SafeWriteResult extends FileMetadataUpdateResult {
  /** What the file says now. */
  embedded?: EditableBookMetadata;
}

const same = (a: string | undefined, b: string | undefined) =>
  (a ?? "").replace(/\s+/g, " ").trim() === (b ?? "").replace(/\s+/g, " ").trim();

/** A digital signature covers the whole file: any change makes it invalid. */
async function isSignedPdf(filePath: string): Promise<boolean> {
  const bytes = await fs.promises.readFile(filePath);
  return bytes.includes("/ByteRange") && /\/Type\s*\/Sig\b|\/SubFilter\s*\/(?:adbe|ETSI)/.test(bytes.toString("latin1"));
}

/**
 * Only the fields given change: the others keep what the file already says, and
 * an empty text clears. The copy is left at `backupPath` for the caller.
 */
export async function writeBookMetadataSafely(
  filePath: string,
  fileType: string | null | undefined,
  metadata: EditableBookMetadata,
  backupPath: string,
): Promise<SafeWriteResult> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  if (fieldsStoredInFile(type).length === 0) {
    return { success: false, warnings: [], error: `Edicao de metadados nao suportada para ${type.toUpperCase()}.` };
  }
  if (type === "pdf" && await isSignedPdf(filePath)) {
    return { success: false, warnings: [], error: "PDF com assinatura digital: gravar nele invalidaria a assinatura." };
  }
  const current = await readBookMetadataFromFileStrict(filePath, type);
  const given = Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined)) as EditableBookMetadata;
  const next: EditableBookMetadata = { ...current, ...given };

  await fs.promises.mkdir(path.dirname(backupPath), { recursive: true });
  await fs.promises.copyFile(filePath, backupPath, fs.constants.COPYFILE_FICLONE);
  const restore = async () => {
    const temporary = `${filePath}.lyceum-restore`;
    await fs.promises.copyFile(backupPath, temporary, fs.constants.COPYFILE_FICLONE);
    await fs.promises.rename(temporary, filePath);
  };
  try {
    const result = await writeBookMetadataToFile(filePath, type, next);
    if (!result.success) return result;
    const embedded = await readBookMetadataFromFileStrict(filePath, type);
    const titleKept = !next.title || same(embedded.title, next.title);
    const authorsKept = !next.author || same(splitPeople(embedded.author).join("&"), splitPeople(next.author).join("&"));
    // A PDF title such as "Document1" is written, but never read back as a title.
    if ((!titleKept && !(type === "pdf" && !embedded.title)) || (!authorsKept && !(type === "pdf" && !embedded.author))) {
      await restore();
      return { success: false, warnings: result.warnings, error: "O arquivo nao guardou os dados como esperado; o original foi mantido." };
    }
    return { ...result, embedded };
  } catch (error) {
    await restore().catch(() => undefined);
    throw error;
  }
}
