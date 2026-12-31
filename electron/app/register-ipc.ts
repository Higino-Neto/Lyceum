import fs from "node:fs";
import path from "node:path";
import electron, { type IpcMain } from "electron";
import { hashFile, runPdfToolInWorker } from "../workers/processingClient";
import { registerPdfToolsHandlers } from "../handlers/pdf-tools.handler";
import { registerPdfSource } from "../services/pdfSourceRegistry";
import { USER_DATA_PATH } from "../services/file-service";
import { getDocumentByHash, updateDocumentFileIdentity } from "../local-database";
import { getLibraryRoots } from "../services/library-roots";
import { scanLibrary as queueLibraryScan } from "../services/library-service";
import { registerUpdateHandlers } from "../services/update-service";
import { registerWindowHandlers } from "../handlers/windows.handler";
import { registerWebHandlers } from "../handlers/web.handler";
import { registerWebLiveHandlers } from "../handlers/web-live.handler";
import { runWebLiveCommand } from "../services/web-live-host";
import { registerFileDialogHandlers } from "../handlers/file-dialogs.handler";
import { registerGoogleDriveHandlers } from "../handlers/google-drive.handler";
import {
  focusMainWindow,
  sendToMainWindow,
  showOpenDialogSafe,
  showSaveDialogForMainWindow,
} from "./main-window";
import {
  WEB_ARTICLE_EXTENSIONS,
  renderWebPage,
  storeWebPaper,
  webReaderSession,
} from "../services/web-reader-host";
import { openReadableFile, saveBytesToLibrary } from "../services/library-files";
import { getGoogleDriveService } from "./google-services";
import { createAppWindow, loadRendererRoute } from "./windows";
import { registerSignInHandlers } from "../handlers/sign-in.handler";
import { registerDeepLinkHandlers } from "./deep-links";
import { registerConversionHandlers } from "../handlers/conversion.handler";
import { registerDocumentHandlers } from "../handlers/documents.handler";
import { registerKindleHandlers } from "../handlers/kindle.handler";
import { showInFolder } from "../services/show-in-folder";
import { registerPrintHandlers } from "../handlers/print.handler";
import { registerSaveCopyHandlers } from "../handlers/save-copy.handler";
import { outputFolder } from "../services/page-reader";
import { registerPageReaderHandlers } from "../handlers/page-reader.handler";
import { registerUsbHandlers } from "../handlers/usb.handler";

const { BrowserWindow } = electron;

/**
 * IPC handlers registered at load time, before app ready. Handlers that need
 * the database are registered in register-data-handlers.ts once it is open.
 */
export function registerIpcHandlers(ipcMain: IpcMain): void {
  registerDocumentHandlers(ipcMain);
  registerUsbHandlers(ipcMain);
  registerKindleHandlers(ipcMain);
  registerConversionHandlers(ipcMain);
  registerPageReaderHandlers(ipcMain);
  registerDeepLinkHandlers(ipcMain);
  registerSignInHandlers(ipcMain);

  registerWebHandlers(ipcMain, {
    // Session cookies included: a sign-in done in a live page unlocks paywalled PDFs.
    fetch: (url, init) => webReaderSession().fetch(url, { ...init, credentials: "include" }),
    openPdf: storeWebPaper,
    renderPage: renderWebPage,
    saveToLibrary: (fileName, bytes) => saveBytesToLibrary(fileName, bytes, WEB_ARTICLE_EXTENSIONS),
    openExternal: (url) => electron.shell.openExternal(url),
  });

  registerWebLiveHandlers(ipcMain, { runCommand: runWebLiveCommand });

  registerGoogleDriveHandlers(ipcMain, {
    service: getGoogleDriveService,
    sendProgress: (payload) => sendToMainWindow("drive:progress", payload),
    onLibraryChanged: () => {
      void queueLibraryScan().catch(() => undefined);
    },
    focusWindow: focusMainWindow,
  });

  registerFileDialogHandlers(ipcMain, {
    showOpenDialog: showOpenDialogSafe,
    openReadableFile,
  });

  registerSaveCopyHandlers(ipcMain, {
    bookPath: (fileHash) => getDocumentByHash(fileHash)?.filePath ?? null,
    libraryFolders: () => getLibraryRoots().map((root) => root.path),
    pagesFolder: outputFolder,
    showOpenDialog: showOpenDialogSafe,
    runPdfTool: (request) => runPdfToolInWorker(request),
    foldersFile: () => path.join(USER_DATA_PATH(), "save-folders.json"),
    hashFile: async (filePath) => (await hashFile(filePath)).fileHash,
    onReplaced: (change, filePath) => {
      const { from, to } = change;
      updateDocumentFileIdentity(from, to, filePath, fs.statSync(filePath).size);
      registerPdfSource(to, filePath);
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed()) continue;
        window.webContents.send("book:file-replaced", change);
        window.webContents.send("notes:changed");
      }
      sendToMainWindow("library:updated");
    },
    onSaved: () => {
      void queueLibraryScan().catch(() => undefined);
    },
    showInFolder: (filePath) => void showInFolder(filePath),
  });

  registerPrintHandlers(ipcMain, {
    bookPath: (fileHash) => getDocumentByHash(fileHash)?.filePath ?? null,
    pagesFolder: outputFolder,
    showSaveDialog: (options) => showSaveDialogForMainWindow(options),
    runPdfTool: (request) => runPdfToolInWorker(request),
  });

  registerPdfToolsHandlers(ipcMain, {
    showOpenDialog: showOpenDialogSafe,
    showSaveDialog: (options) => showSaveDialogForMainWindow(options),
    runPdfTool: (request, onProgress) => runPdfToolInWorker(request, { onProgress }),
    sendProgress: (payload) => sendToMainWindow("tools:progress", payload),
    showInFolder: (filePath) => void showInFolder(filePath),
    prepareBuilderSource: async (filePath, onProgress) => {
      const { prepareBuilderSource } = await import("../services/builder-sources");
      return prepareBuilderSource(filePath, onProgress);
    },
  });

  registerWindowHandlers(ipcMain, {
    resolveWindow: (event) => BrowserWindow.fromWebContents(event.sender),
    openReadingWindow: (data) => {
      const newWindow = createAppWindow({
        title: `${data.fileName} - Lyceum`,
        minWidth: 480,
        minHeight: 360,
      });

      loadRendererRoute(newWindow, "/reader-window", {
        mode: "detached",
        fileHash: data.fileHash,
        fileType: data.fileType,
        fileName: data.fileName,
        filePath: data.filePath,
        pdfRenderer: data.pdfRenderer,
        source: data.source,
        libraryDocumentId: data.libraryDocumentId,
      });
    },
  });

  registerUpdateHandlers(ipcMain);
}
