import path from "node:path";
import { shell } from "electron";
import { addDocument, getDocumentByHash, getDocumentByPath } from "../local-database";
import { deleteBook } from "../services/document-service";
import { convertPdfToEpubInWorker } from "../workers/processingClient";
import { filePathString, nonEmptyString } from "../ipc/validation";
import { sendToMainWindow } from "../app/main-window";
import fs from "fs";
import type { BookFormat } from "../../src/lib/lyceum";
import type { ConversionRequestOptions } from "../workers/protocol";
import type { OutputPreviewRequest } from "../services/output-preview";
import electron, { type IpcMain } from "electron";
import {
  attachConversionOutput,
  cancelConversionJob,
  convertTextualToPdfWithChromium,
  createUniqueConvertedEpubPath,
  createUniqueConvertedPdfPath,
  forgetConversionOutput,
  getLyceumPackageRoot,
  isConversionOutputOfSession,
  loadLyceumConversionModule,
  runGenericDocumentConversion,
  runGenericFileConversion,
  runOutputPreview,
  runTrackedConversion,
} from "../services/conversion-service";
import { copyWindowsMtpBookToTemp } from "../services/usb-devices";
import { THUMBNAILS_DIR } from "../services/file-service";
import { findNextEngine, nextEngineCapabilities } from "../../src/lib/lyceum/conversion/nextEngine";

const { app } = electron;

export function registerConversionHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("conversion:has-next-engine", () => findNextEngine() !== null);
  ipcMain.handle("conversion:next-engine-formats", () => {
    const folder = findNextEngine();
    return folder ? nextEngineCapabilities(folder).formats : null;
  });

  ipcMain.handle("conversion:list-targets", async (_, fileHash: string) => {
    const {
      inferBookFormatFromPath,
      listTargetsForSourceFormat,
    } = await loadLyceumConversionModule();
    const doc = getDocumentByHash(fileHash);

    if (!doc?.filePath) {
      return { success: false, targets: [], error: "Livro nao encontrado na biblioteca" };
    }

    const sourceFormat = inferBookFormatFromPath(doc.filePath) || doc.fileType;
    return {
      success: true,
      sourceFormat,
      targets: listTargetsForSourceFormat(sourceFormat),
    };
  });

  ipcMain.handle("conversion:run", async (_, fileHash: string, targetFormat: BookFormat, requestOptions?: ConversionRequestOptions) => {
    const onProgress = requestOptions?.jobId
      ? (progress: number, message?: string) => sendToMainWindow("conversion:progress", { jobId: requestOptions.jobId, progress, message })
      : undefined;
    return runTrackedConversion(requestOptions?.jobId, (signal) =>
      runGenericDocumentConversion(fileHash, targetFormat, requestOptions, signal, onProgress));
  });

  ipcMain.handle("conversion:run-file", async (_, filePath: string, targetFormat: BookFormat, requestOptions?: ConversionRequestOptions) => {
    const onProgress = requestOptions?.jobId
      ? (progress: number, message?: string) => sendToMainWindow("conversion:progress", { jobId: requestOptions.jobId, progress, message })
      : undefined;
    return runTrackedConversion(requestOptions?.jobId, (signal) =>
      runGenericFileConversion(filePath, targetFormat, requestOptions, signal, onProgress));
  });

  ipcMain.handle("conversion:output-preview", async (_, fileHash: string, request: OutputPreviewRequest) => {
    const { inferBookFormatFromPath } = await loadLyceumConversionModule();
    const doc = getDocumentByHash(fileHash);
    if (!doc?.filePath || !fs.existsSync(doc.filePath)) {
      return { success: false, error: "Arquivo de origem nao encontrado no disco" };
    }
    const sourceFormat = inferBookFormatFromPath(doc.filePath) || doc.fileType;
    return runOutputPreview(doc.filePath, sourceFormat, request);
  });

  ipcMain.handle("conversion:output-preview-file", async (_, filePath: string, request: OutputPreviewRequest) => {
    const { inferBookFormatFromPath } = await loadLyceumConversionModule();
    const localPath = filePath.startsWith("::") ? await copyWindowsMtpBookToTemp(filePath) : filePath;
    if (!localPath || !fs.existsSync(localPath)) {
      return { success: false, error: "Arquivo de origem nao encontrado no disco" };
    }
    const sourceFormat = inferBookFormatFromPath(localPath);
    if (!sourceFormat) return { success: false, error: "Formato de origem nao suportado" };
    return runOutputPreview(localPath, sourceFormat, request);
  });

  ipcMain.handle("conversion:cancel", (_, jobId: string) => {
    return { success: true, active: cancelConversionJob(jobId) };
  });

  ipcMain.handle("conversion:delete-output", async (_, rawOutputPath: unknown, rawOutputHash: unknown) => {
    try {
      const outputPath = filePathString(rawOutputPath, "outputPath");
      const outputHash = nonEmptyString(rawOutputHash, "outputHash");
      const resolvedPath = path.resolve(outputPath);
      if (!isConversionOutputOfSession(resolvedPath, outputHash)) {
        return { success: false, error: "O arquivo nao pertence a uma conversao desta sessao" };
      }
      const documentAtPath = getDocumentByPath(resolvedPath);
      if (documentAtPath?.fileHash) {
        const deleted = await deleteBook(documentAtPath.fileHash, true);
        if (!deleted.success) return deleted;
      } else {
        await shell.trashItem(resolvedPath);
      }
      forgetConversionOutput(resolvedPath);
      sendToMainWindow("library:updated");
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("pdf:convert-to-epub", async (_, fileHash: string) => {
    try {
      const doc = getDocumentByHash(fileHash);

      if (!doc || !doc.filePath) {
        return { success: false, error: "PDF não encontrado na biblioteca" };
      }

      if (!doc.filePath.toLowerCase().endsWith(".pdf")) {
        return { success: false, error: "A conversão está disponível apenas para PDFs" };
      }

      if (!fs.existsSync(doc.filePath)) {
        return { success: false, error: "Arquivo PDF não encontrado no disco" };
      }

      const outputPath = createUniqueConvertedEpubPath(doc.filePath);
      const converted = await convertPdfToEpubInWorker({
        sourcePath: doc.filePath,
        outputPath,
        thumbnailsDir: THUMBNAILS_DIR(),
        pdfImageTempDir: path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", fileHash),
        metadata: {
          title: doc.title ? path.basename(doc.title, path.extname(doc.title)) : path.basename(doc.filePath, ".pdf"),
          author: doc.author || undefined,
          language: doc.language || undefined, // the source file's own language wins
          publisher: doc.publisher || undefined,
          description: doc.description || undefined,
        },
      });
      const epubHash = converted.fileHash;
      const existing = getDocumentByHash(epubHash) || getDocumentByPath(outputPath);
      const thumbnailPath = converted.thumbnailPath;
      const numPages = converted.numPages || 1;

      if (!existing) {
        addDocument(
          path.basename(outputPath, ".epub"),
          outputPath,
          epubHash,
          thumbnailPath || undefined,
          numPages || Math.max(1, converted.report.sectionCount),
          "epub",
          doc.isSynced ? 1 : 0,
        );
      }

      attachConversionOutput(doc, epubHash);

      sendToMainWindow("library:updated");

      return {
        success: true,
        outputPath,
        fileHash: epubHash,
        report: converted.report,
      };
    } catch (error) {
      console.error("[pdf:convert-to-epub] Error:", error);
      return {
        success: false,
        error: error instanceof Error ? error.message : "Erro ao converter PDF para EPUB",
      };
    }
  });

  ipcMain.handle("epub:convert-to-pdf", async (_, fileHash: string) => {
    try {
      const doc = getDocumentByHash(fileHash);

      if (!doc || !doc.filePath) {
        return { success: false, error: "EPUB não encontrado na biblioteca" };
      }

      if (!doc.filePath.toLowerCase().endsWith(".epub")) {
        return { success: false, error: "A conversão está disponível apenas para EPUBs" };
      }

      if (!fs.existsSync(doc.filePath)) {
        return { success: false, error: "Arquivo EPUB não encontrado no disco" };
      }

      const outputPath = createUniqueConvertedPdfPath(doc.filePath);
      const converted = await convertTextualToPdfWithChromium({
        sourcePath: doc.filePath,
        sourceFormat: "epub",
        targetFormat: "pdf",
        packageRoot: getLyceumPackageRoot(fileHash),
        outputPath,
        thumbnailsDir: THUMBNAILS_DIR(),
        metadata: {
          title: doc.title ? path.basename(doc.title, path.extname(doc.title)) : path.basename(doc.filePath, ".epub"),
          author: doc.author || undefined,
        },
      });
      const pdfHash = converted.fileHash;
      const existing = getDocumentByHash(pdfHash) || getDocumentByPath(outputPath);
      const thumbnailPath = converted.thumbnailPath;

      if (!existing) {
        addDocument(
          path.basename(outputPath, ".pdf"),
          outputPath,
          pdfHash,
          thumbnailPath || undefined,
          converted.report.pageCount,
          "pdf",
          doc.isSynced ? 1 : 0,
        );
      }

      attachConversionOutput(doc, pdfHash);

      sendToMainWindow("library:updated");

      return {
        success: true,
        outputPath,
        fileHash: pdfHash,
        report: converted.report,
      };
    } catch (error) {
      console.error("[epub:convert-to-pdf] Error:", error);
      return {
        success: false,
        error: error instanceof Error ? error.message : "Erro ao converter EPUB para PDF",
      };
    }
  });
}
