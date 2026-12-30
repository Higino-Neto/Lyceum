import type { IpcMain, OpenDialogOptions, OpenDialogReturnValue } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filePathString, nonEmptyString } from "../ipc/validation";
import { getUniqueFilePath, isPathWithin } from "../services/file-service";
import { bookPdfSource } from "../services/book-pdf";
import type { PdfToolResponse, PdfToolRequest } from "../services/pdf-tools-types";
import type { BookFileReplaced, SaveCopyRequest, SaveCopyResult } from "../services/save-copy-types";
import { say } from "../main-text";

export interface SaveCopyDependencies {
  bookPath: (fileHash: string) => string | null;
  /** The library and the folders added to it. */
  libraryFolders: () => string[];
  /** Where the pages set by the page engine are kept. */
  pagesFolder: () => string;
  showOpenDialog: (options: OpenDialogOptions) => Promise<OpenDialogReturnValue>;
  runPdfTool: (request: PdfToolRequest) => Promise<PdfToolResponse>;
  onSaved: (filePath: string) => void;
  /** The folders used last, kept between sessions. */
  foldersFile: () => string;
  hashFile: (filePath: string) => Promise<string>;
  /** The book was written over: its notes, place and record go on with the new file. */
  onReplaced: (change: BookFileReplaced, filePath: string) => void;
  showInFolder: (filePath: string) => void;
}

const LAYER_NAME = /^[a-z0-9]{1,32}$/;
const RENAME_TRIES = 6;
const RECENT_FOLDERS = 4;

/** In one step, so that the book is never half written. Windows may still be reading it. */
async function moveOver(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error) {
      if (attempt >= RENAME_TRIES || !["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
}

const UNSAFE_NAME = /[\\/:*?"<>|]+/g;

export function registerSaveCopyHandlers(ipcMain: IpcMain, dependencies: SaveCopyDependencies): void {
  // Besides the library, only folders the reader picked in a system dialog.
  const pickedFolders = new Set<string>();
  let recent: string[] | null = null;
  const recentFolders = (): string[] => {
    if (recent) return recent;
    try {
      const stored = JSON.parse(fs.readFileSync(dependencies.foldersFile(), "utf8")) as unknown;
      recent = Array.isArray(stored) ? stored.filter((folder): folder is string => typeof folder === "string" && path.isAbsolute(folder)).slice(0, RECENT_FOLDERS) : [];
    } catch {
      recent = [];
    }
    recent.forEach((folder) => pickedFolders.add(folder));
    return recent;
  };
  const remember = (folder: string) => {
    recent = [folder, ...recentFolders().filter((other) => other !== folder)].slice(0, RECENT_FOLDERS);
    void fs.promises.writeFile(dependencies.foldersFile(), JSON.stringify(recent)).catch(() => undefined);
  };
  const saved = new Set<string>();

  ipcMain.handle("save-copy:pick-folder", async (_, near: unknown): Promise<string | null> => {
    const result = await dependencies.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
      ...(typeof near === "string" && near ? { defaultPath: near } : {}),
    });
    const folder = result.canceled ? undefined : result.filePaths[0];
    if (!folder) return null;
    pickedFolders.add(path.resolve(folder));
    return folder;
  });

  ipcMain.handle("save-copy:folders", (): string[] =>
    recentFolders().filter((folder) => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()));

  ipcMain.handle("save-copy:run", async (_, request: SaveCopyRequest): Promise<SaveCopyResult> => {
    let workspace: string | null = null;
    let unfinished: string | null = null;
    try {
      const fileHash = nonEmptyString(request.fileHash, "fileHash", 128);
      const original = dependencies.bookPath(fileHash) ?? filePathString(request.filePath, "filePath");
      const markPdf = async (outputPath: string) => {
        workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-copy-"));
        const source = await bookPdfSource(request, original, dependencies.pagesFolder, workspace);
        const [marksLayer, dropLayer] = [request.marksLayer, request.dropLayer].map((name) => (typeof name === "string" && LAYER_NAME.test(name) ? name : undefined));
        await dependencies.runPdfTool({
          operation: "mark-pdf",
          input: {
            source, outputPath, marks: Array.isArray(request.marks) ? request.marks : [],
            paper: request.paper, bleach: request.bleach, marksLayer, dropLayer, title: request.title, author: request.author,
          },
        });
      };

      if (request.replace === true) {
        const target = await fs.promises.realpath(original);
        if (request.format !== "pdf" || request.pagesFile || path.extname(target).toLowerCase() !== ".pdf") throw new Error(say("Only a PDF can be replaced.", "Só um PDF pode ser substituído."));
        await fs.promises.access(target, fs.constants.W_OK);
        // Beside the book: only within a disk can a file take the place of another at once.
        unfinished = path.join(path.dirname(target), `.lyceum-${process.pid}-${Date.now()}.tmp`);
        await markPdf(unfinished);
        await fs.promises.chmod(unfinished, (await fs.promises.stat(target)).mode);
        const to = await dependencies.hashFile(unfinished);
        await moveOver(unfinished, target);
        unfinished = null;
        saved.add(original);
        const marksLayer = request.marks?.length && LAYER_NAME.test(request.marksLayer ?? "") ? request.marksLayer! : null;
        dependencies.onReplaced({ from: fileHash, to, marksLayer }, original);
        return { success: true, filePath: original, fileHash: to };
      }

      const folder = path.resolve(filePathString(request.folder, "folder"));
      recentFolders();
      const allowed = folder === path.dirname(path.resolve(original)) || pickedFolders.has(folder) ||
        dependencies.libraryFolders().some((root) => isPathWithin(root, folder));
      if (!allowed || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(say("Choose a folder that exists.", "Escolha uma pasta que exista."));
      const name = nonEmptyString(request.name, "name", 240).replace(UNSAFE_NAME, " ").replace(/\s+/g, " ").replace(/^\.+/, "").trim();
      if (!name) throw new Error(say("Invalid file name", "Nome de arquivo inválido"));

      const extension = request.format === "pdf" ? ".pdf" : path.extname(original);
      // Never over a file that exists, the original least of all.
      const outputPath = getUniqueFilePath(folder, `${name}${extension}`);
      if (request.format === "original") {
        await fs.promises.copyFile(original, outputPath, fs.constants.COPYFILE_EXCL);
      } else {
        await markPdf(outputPath);
      }
      saved.add(outputPath);
      remember(folder);
      dependencies.onSaved(outputPath);
      return { success: true, filePath: outputPath };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      if (unfinished) await fs.promises.rm(unfinished, { force: true }).catch(() => undefined);
      if (workspace) await fs.promises.rm(workspace, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  ipcMain.handle("save-copy:show", (_, filePath: unknown) => {
    if (typeof filePath === "string" && saved.has(filePath) && fs.existsSync(filePath)) dependencies.showInFolder(filePath);
  });
}
