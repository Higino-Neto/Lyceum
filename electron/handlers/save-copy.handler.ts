import type { IpcMain, OpenDialogOptions, OpenDialogReturnValue } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filePathString, nonEmptyString } from "../ipc/validation";
import { getUniqueFilePath, isPathWithin } from "../services/file-service";
import type { MarkPdfInput, PdfMark, PdfToolResponse, PdfToolRequest } from "../services/pdf-tools-types";

export interface SaveCopyRequest {
  fileHash: string;
  filePath?: string;
  /** "original": the file as it is. */
  format: "pdf" | "original";
  name: string;
  folder: string;
  /** Pages set by Lyceum, for a book that is not a PDF. */
  pagesFile?: string | null;
  /** The PDF with what was drawn or written on it. */
  edited?: Uint8Array | null;
  marks: PdfMark[];
  paper?: MarkPdfInput["paper"] | null;
  title?: string;
  author?: string;
}

export type SaveCopyResult = { success: true; filePath: string } | { success: false; error: string };

export interface SaveCopyDependencies {
  bookPath: (fileHash: string) => string | null;
  /** The library and the folders added to it. */
  libraryFolders: () => string[];
  /** Where the pages set by the page engine are kept. */
  pagesFolder: () => string;
  showOpenDialog: (options: OpenDialogOptions) => Promise<OpenDialogReturnValue>;
  runPdfTool: (request: PdfToolRequest) => Promise<PdfToolResponse>;
  onSaved: (filePath: string) => void;
  showInFolder: (filePath: string) => void;
}

const UNSAFE_NAME = /[\\/:*?"<>|]+/g;

export function registerSaveCopyHandlers(ipcMain: IpcMain, dependencies: SaveCopyDependencies): void {
  // Besides the library, only folders the reader picked in a system dialog.
  const pickedFolders = new Set<string>();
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

  ipcMain.handle("save-copy:run", async (_, request: SaveCopyRequest): Promise<SaveCopyResult> => {
    let workspace: string | null = null;
    try {
      const original = dependencies.bookPath(nonEmptyString(request.fileHash, "fileHash", 128)) ?? filePathString(request.filePath, "filePath");
      const folder = path.resolve(filePathString(request.folder, "folder"));
      const allowed = folder === path.dirname(path.resolve(original)) || pickedFolders.has(folder) ||
        dependencies.libraryFolders().some((root) => isPathWithin(root, folder));
      if (!allowed || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error("Escolha uma pasta que exista.");
      const name = nonEmptyString(request.name, "name", 240).replace(UNSAFE_NAME, " ").replace(/\s+/g, " ").replace(/^\.+/, "").trim();
      if (!name) throw new Error("Nome de arquivo inválido");

      const extension = request.format === "pdf" ? ".pdf" : path.extname(original);
      // Never over a file that exists, the original least of all.
      const outputPath = getUniqueFilePath(folder, `${name}${extension}`);
      if (request.format === "original") {
        await fs.promises.copyFile(original, outputPath, fs.constants.COPYFILE_EXCL);
      } else {
        let source = original;
        if (request.pagesFile) {
          source = path.resolve(request.pagesFile);
          if (!isPathWithin(dependencies.pagesFolder(), source)) throw new Error("Páginas desconhecidas");
        } else if (request.edited?.byteLength) {
          workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-copy-"));
          source = path.join(workspace, "edited.pdf");
          await fs.promises.writeFile(source, request.edited);
        }
        if (path.extname(source).toLowerCase() !== ".pdf") throw new Error("Este livro não tem páginas em PDF");
        const marks = Array.isArray(request.marks) ? request.marks : [];
        await dependencies.runPdfTool({
          operation: "mark-pdf",
          input: { source, outputPath, marks, paper: request.paper ?? undefined, title: request.title, author: request.author },
        });
      }
      saved.add(outputPath);
      dependencies.onSaved(outputPath);
      return { success: true, filePath: outputPath };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      if (workspace) await fs.promises.rm(workspace, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  ipcMain.handle("save-copy:show", (_, filePath: unknown) => {
    if (typeof filePath === "string" && saved.has(filePath) && fs.existsSync(filePath)) dependencies.showInFolder(filePath);
  });
}
