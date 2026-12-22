import electron, { type IpcMain } from "electron";
import {
  hasSettablePages,
  normalizePageLook,
  normalizePlace,
  type SetPages,
} from "../../src/core/page-reader/look";
import { filePathString, nonEmptyString } from "../ipc/validation";
import { getDocumentByHash } from "../local-database";
import { registerEpubSource } from "../services/epubStreamSource";
import {
  closePageSessions,
  findPageEngine,
  getPageSession,
  openPageSession,
  releasePageSession,
  resumePageSession,
  setPageReaderEnabled,
  setPagesFolder,
} from "../services/page-reader";
import { prepareReaderCopy } from "../services/reader-format-service";
import fs from "node:fs";
import path from "node:path";

const { app } = electron;

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function attempt<T>(work: () => Promise<T> | T): Promise<Result<T>> {
  try {
    return { success: true, data: await work() };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function registerPageReaderHandlers(ipcMain: IpcMain): void {
  const watched = new Set<number>();
  const keyFor = (sender: Electron.WebContents, fileHash: unknown) => `${sender.id}:${nonEmptyString(fileHash, "fileHash", 128)}`;
  const bookPath = (fileHash: string, filePath: unknown): string => {
    const known = getDocumentByHash(fileHash)?.filePath;
    const candidate = known && fs.existsSync(known) ? known : filePathString(filePath, "filePath");
    if (!hasSettablePages(candidate)) throw new Error("this format has no pages to set");
    return candidate;
  };

  ipcMain.handle("page-reader:available", () => findPageEngine() !== null);
  ipcMain.handle("page-reader:enable", (_, value: unknown) => setPageReaderEnabled(value === true));

  /** Opens the book and sets its first pages in one trip. */
  ipcMain.handle("page-reader:open", (event, fileHash: string, filePath: unknown, look: unknown, place: unknown): Promise<Result<SetPages | null>> =>
    attempt(async () => {
      const { sender } = event;
      const key = keyFor(sender, fileHash);
      const session = openPageSession(key, bookPath(fileHash, filePath));
      if (!watched.has(sender.id)) {
        watched.add(sender.id);
        const { id } = sender;
        sender.once("destroyed", () => {
          watched.delete(id);
          closePageSessions(`${id}:`);
        });
      }
      return session.set(normalizePageLook(look), normalizePlace(place));
    }));

  ipcMain.handle("page-reader:set", (event, fileHash: string, filePath: unknown, look: unknown, place: unknown, shown: unknown): Promise<Result<SetPages | null>> =>
    attempt(() => {
      const session = resumePageSession(keyFor(event.sender, fileHash), () => bookPath(fileHash, filePath));
      if (typeof shown === "string") session.forgetBefore(shown);
      return session.set(normalizePageLook(look), normalizePlace(place));
    }));

  ipcMain.handle("page-reader:place", (event, fileHash: string, page: unknown, top: unknown): Promise<Result<string>> =>
    attempt(() => getPageSession(keyFor(event.sender, fileHash)).place(Number(page) || 0, Number(top) || 0)));

  ipcMain.handle("page-reader:close", (event, fileHash: string) => releasePageSession(keyFor(event.sender, fileHash)));

  /** The copy the usual EPUB reader needs, for a book opened without one. */
  ipcMain.handle("page-reader:prepare-usual", (_, fileHash: string, filePath: unknown): Promise<Result<true>> =>
    attempt(async () => {
      const hash = nonEmptyString(fileHash, "fileHash", 128);
      const copy = await prepareReaderCopy(bookPath(hash, filePath), hash);
      if (copy.fileType === "epub") registerEpubSource(hash, copy.readPath);
      return true as const;
    }));

  void app.whenReady().then(() => setPagesFolder(path.join(app.getPath("userData"), "page-reader")));
  app.on("will-quit", () => closePageSessions());
}
