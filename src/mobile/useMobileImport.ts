import { useMobileChoice } from "./MobileConfirmDialog";
import { translate, useTranslation } from "../i18n";
import { extractMobileMetadata } from "./mobileMetadata";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { createBookFromFile, inferFileType, readFileAsDataUrl } from "./storage";
import { hashMobileFile } from "./mobileBackup";
import { findDuplicateBook } from "./libraryModel";
import { getStoredBookPatch, writeMobileBookFile } from "./bookFileStorage";
import { acknowledgeNativeBook, getPendingNativeBooks, listenForIncomingBooks, loadNativeBook, pickNativeBooks, supportsNativeDocumentPicker, supportsNativeIncomingBooks, type NativeImportFile } from "./incomingBooksBridge";
import type { MobileBook, MobileTab } from "./types";
import type { useMobileLibrary } from "./useMobileLibrary";
import { docxFileToEpub, isDocxFile } from "./docxToEpub";
import type { useMobileReaderState } from "./useMobileReaderState";
import { supportsNativeFiles } from "./platform/nativeFiles";
import { importBookNative, UnsupportedBookError } from "./library/importBooks";
import { runBookIntake } from "./library/bookIntake";
import { bookFileUrl } from "./library/bookFiles";
interface ImportJob {
  id: string;
  name: string;
  progress: number;
  status: "reading" | "processing" | "done" | "cancelled" | "error";
  message?: string;
}

interface ImportCandidate {
  key: string;
  name: string;
  size: number;
  loadFile: (signal: AbortSignal, onProgress: (loaded: number, total: number) => void) => Promise<File>;
  acknowledge?: () => Promise<void>;
}

export function useMobileImport({ stateRef, repositoryReady, setState, setReaderDataUrls, setActiveTab, folderId, extractThumbnailPatch }: Pick<ReturnType<typeof useMobileLibrary>, "stateRef" | "repositoryReady" | "setState"> & Pick<ReturnType<typeof useMobileReaderState>, "setReaderDataUrls"> & { setActiveTab: (tab: MobileTab) => void; folderId?: string; extractThumbnailPatch: (book: MobileBook, file: File) => Promise<Partial<MobileBook>> }) {
  const { t } = useTranslation();
  const choose = useMobileChoice();
  const libraryQuery = { folderId };
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importControllersRef = useRef(new Map<string, AbortController>());
  const incomingProcessingRef = useRef(new Set<string>());
  const [importJobs, setImportJobs] = useState<ImportJob[]>([]);
  const updateImportJob = (jobId: string, patch: Partial<ImportJob>) => {
    setImportJobs((current) => current.map((job) => job.id === jobId ? { ...job, ...patch } : job));
  };

  const importCandidates = async (candidates: ImportCandidate[], folderId = libraryQuery.folderId, openFirstAfterImport = false): Promise<number> => {
    if (!candidates.length) return 0;
    const imported: MobileBook[] = [];
    const existing = [...stateRef.current.books];

    for (const candidate of candidates) {
      const jobId = `import_${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const controller = new AbortController();
      importControllersRef.current.set(jobId, controller);
      setImportJobs((current) => [...current.filter((job) => job.status === "reading" || job.status === "processing"), {
        id: jobId,
        name: candidate.name,
        progress: 0,
        status: "reading",
      }]);

      try {
        const loaded = await candidate.loadFile(controller.signal, (loadedBytes, total) => {
          const progress = total > 0 ? Math.round((loadedBytes / total) * 58) : 12;
          updateImportJob(jobId, { progress: Math.min(58, progress), status: "reading", message: translate("mobile:imports.readingFile") });
        });
        if (controller.signal.aborted) throw new DOMException(translate("mobile:errors.importCancelled"), "AbortError");
        // Word documents become an EPUB here; the hash stays the document's own, so re-importing it is a duplicate.
        const contentHash = await hashMobileFile(loaded);
        let file = loaded;
        if (isDocxFile(loaded)) {
          updateImportJob(jobId, { progress: 60, status: "processing", message: translate("mobile:imports.convertingWord") });
          file = await docxFileToEpub(loaded);
        }
        if (!inferFileType(file)) throw new Error(`Formato nao suportado: ${file.name}`);
        const duplicate = [...existing, ...imported].find(book => book.contentHash === contentHash) || findDuplicateBook([...existing, ...imported].filter(book => !book.contentHash), file);
        let duplicateAction: string | null = null;
        if (duplicate) {
          duplicateAction = await choose(
            translate("mobile:imports.duplicatePrompt", { file: file.name, title: duplicate.title }),
            [
              { value: "skip", label: translate("mobile:imports.conflicts.skip") },
              { value: "merge", label: translate("mobile:imports.conflicts.merge") },
              { value: "replace", label: translate("mobile:imports.conflicts.replace") },
            ],
          );
        }
        if (controller.signal.aborted) throw new DOMException(translate("mobile:errors.importCancelled"), "AbortError");
        if (duplicate && duplicateAction !== "replace") {
          if (duplicateAction === "merge") {
            const metadata = await extractMobileMetadata(file, duplicate.fileType).catch(() => ({}));
            const patch = Object.fromEntries(Object.entries(metadata).filter(([key, value]) => value && !duplicate[key as keyof MobileBook]));
            setState(current => ({ ...current, books: current.books.map(b => b.id === duplicate.id ? { ...b, ...patch, contentHash, updatedAt: new Date().toISOString() } : b) }));
          }
          toast(
            duplicateAction === "merge"
              ? translate("mobile:imports.metadataMerged")
              : translate("mobile:imports.skipped", { name: file.name }),
          );
          updateImportJob(jobId, { progress: 100, status: "done", message: translate("mobile:imports.alreadyInLibrary") });
          await candidate.acknowledge?.();
          continue;
        }
        const dataUrl = await readFileAsDataUrl(file, {
          signal: controller.signal,
          onProgress: (loaded, total) => {
            const progress = total > 0 ? 58 + Math.round((loaded / total) * 22) : 68;
            updateImportJob(jobId, { progress: Math.min(80, progress), status: "reading", message: translate("mobile:imports.preparingBook") });
          },
        });
        updateImportJob(jobId, { progress: 84, status: "processing", message: translate("mobile:imports.extractingCover") });
        const book = duplicate && duplicateAction === "replace" ? { ...duplicate, contentHash } : { ...createBookFromFile(file, dataUrl, folderId), contentHash };
        const thumbnailPatch = await extractThumbnailPatch(book, file);
        if (controller.signal.aborted) throw new DOMException(translate("mobile:errors.importCancelled"), "AbortError");
        const storagePath = await writeMobileBookFile(book, dataUrl, book.folderId);
        const saved = { ...book, ...getStoredBookPatch(book, file, dataUrl, storagePath), ...thumbnailPatch, contentHash };
        if (duplicate) {
          const index = imported.findIndex(b => b.id === duplicate.id);
          if (index >= 0) imported[index] = saved;
          else setState(current => ({ ...current, books: current.books.map(b => b.id === saved.id ? saved : b) }));
        } else imported.push(saved);
        if (storagePath) {
          setReaderDataUrls((current) => ({ ...current, [book.id]: dataUrl }));
        }
        await candidate.acknowledge?.();
        updateImportJob(jobId, { progress: 100, status: "done", message: translate("mobile:imports.imported") });
      } catch (error) {
        const cancelled = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError") || (error instanceof Error && error.message.toLowerCase().includes("cancel"));
        updateImportJob(jobId, {
          status: cancelled ? "cancelled" : "error",
          message: cancelled
            ? translate("mobile:imports.cancelled")
            : error instanceof Error
              ? error.message
              : translate("mobile:imports.fileImportFailed"),
        });
        if (!cancelled) toast.error(error instanceof Error ? error.message : translate("mobile:imports.fileImportFailed"));
      } finally {
        importControllersRef.current.delete(jobId);
        incomingProcessingRef.current.delete(candidate.key);
      }
    }

    if (imported.length) {
      setState((current) => ({
        ...current,
        books: [...imported, ...current.books],
        selectedBookId: imported[0].id,
      }));
      toast.success(t("mobile:imports.bookImported", { count: imported.length }));
      if (openFirstAfterImport) setActiveTab("reader");
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
    return imported.length;
  };

  /** A book sent from another device (device sync); duplicates are skipped silently. */
  const importReceivedFile = async (file: File): Promise<"imported" | "duplicate" | "failed"> => {
    if (!inferFileType(file) && !isDocxFile(file)) return "failed";
    const contentHash = await hashMobileFile(file);
    if (stateRef.current.books.some((book) => book.contentHash === contentHash)) return "duplicate";
    const count = await importCandidates([{
      key: `device-sync:${contentHash}`,
      name: file.name,
      size: file.size,
      loadFile: async () => file,
    }], libraryQuery.folderId);
    return count > 0 ? "imported" : "failed";
  };

  const importFiles = async (files: FileList | null, folderId = libraryQuery.folderId) => {
    if (!files?.length) return;
    await importCandidates(Array.from(files).map((file) => ({
      key: `web:${file.name}:${file.size}:${file.lastModified}`,
      name: file.name,
      size: file.size,
      loadFile: async () => file,
    })), folderId);
  };

  /**
   * Native import: the file is streamed into app storage by the plugin (no
   * base64 through the bridge, so big PDFs never freeze the UI); cover and
   * metadata are read afterwards from the local file.
   */
  const importNativeStreamed = async (files: NativeImportFile[], folderId = libraryQuery.folderId, openFirstAfterImport = false) => {
    const imported: MobileBook[] = [];
    for (const nativeFile of files) {
      if (incomingProcessingRef.current.has(nativeFile.uri)) continue;
      incomingProcessingRef.current.add(nativeFile.uri);
      const jobId = `import_${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const controller = new AbortController();
      importControllersRef.current.set(jobId, controller);
      setImportJobs((current) => [...current.filter((job) => job.status === "reading" || job.status === "processing"), { id: jobId, name: nativeFile.name, progress: 0, status: "reading" }]);
      try {
        const outcome = await importBookNative({ uri: nativeFile.uri, name: nativeFile.name, size: nativeFile.size, mimeType: nativeFile.mimeType }, {
          existing: [...stateRef.current.books, ...imported],
          folderId,
          signal: controller.signal,
          onProgress: (fraction) => updateImportJob(jobId, { progress: Math.min(80, Math.round(fraction * 80)), status: "reading", message: translate("mobile:imports.readingFile") }),
        });
        if (outcome.status === "duplicate") {
          toast(translate("mobile:imports.skipped", { name: nativeFile.name }));
          updateImportJob(jobId, { progress: 100, status: "done", message: translate("mobile:imports.alreadyInLibrary") });
        } else {
          updateImportJob(jobId, { progress: 86, status: "processing", message: translate("mobile:imports.extractingCover") });
          const url = await bookFileUrl(outcome.book);
          const patch = url ? await runBookIntake(outcome.book, url) : {};
          imported.push({ ...outcome.book, ...patch });
          updateImportJob(jobId, { progress: 100, status: "done", message: translate("mobile:imports.imported") });
        }
        await acknowledgeNativeBook(nativeFile.uri).catch(() => undefined);
      } catch (error) {
        const cancelled = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
        const message = cancelled ? translate("mobile:imports.cancelled") : error instanceof UnsupportedBookError ? translate("mobile:m3.import.unsupported") : translate("mobile:imports.fileImportFailed");
        updateImportJob(jobId, { status: cancelled ? "cancelled" : "error", message });
        if (!cancelled) {
          toast.error(message);
          await acknowledgeNativeBook(nativeFile.uri).catch(() => undefined);
        }
      } finally {
        importControllersRef.current.delete(jobId);
        incomingProcessingRef.current.delete(nativeFile.uri);
      }
    }
    if (imported.length) {
      setState((current) => ({ ...current, books: [...imported, ...current.books], selectedBookId: imported[0].id }));
      toast.success(t("mobile:imports.bookImported", { count: imported.length }));
      if (openFirstAfterImport) setActiveTab("reader");
    }
    return imported.length;
  };

  const importNativeFiles = async (files: NativeImportFile[], folderId = libraryQuery.folderId, openFirstAfterImport = false) => {
    if (supportsNativeFiles()) {
      await importNativeStreamed(files, folderId, openFirstAfterImport);
      return;
    }
    const candidates = files.filter((file) => {
      if (incomingProcessingRef.current.has(file.uri)) return false;
      incomingProcessingRef.current.add(file.uri);
      return true;
    }).map((nativeFile): ImportCandidate => ({
      key: nativeFile.uri,
      name: nativeFile.name,
      size: nativeFile.size,
      loadFile: (signal, onProgress) => loadNativeBook(nativeFile, onProgress, signal),
      acknowledge: () => acknowledgeNativeBook(nativeFile.uri),
    }));
    await importCandidates(candidates, folderId, openFirstAfterImport);
  };

  const openFileImporter = async () => {
    if (!supportsNativeDocumentPicker()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      await importNativeFiles(await pickNativeBooks());
    } catch (error) {
      if (!(error instanceof Error && error.message.toLowerCase().includes("cancel"))) {
        toast.error(error instanceof Error ? error.message : translate("mobile:imports.filePickerFailed"));
      }
    }
  };

  useEffect(() => {
    if (!repositoryReady || !supportsNativeIncomingBooks()) return undefined;
    let disposed = false;
    let listener: { remove: () => Promise<void> } | undefined;
    const consumePending = async () => {
      try {
        const pending = await getPendingNativeBooks();
        if (!disposed && pending.length) {
          await importNativeFiles(pending, undefined, true);
        }
      } catch (error) {
        if (!disposed) toast.error(error instanceof Error ? error.message : translate("mobile:imports.sharedFileFailed"));
      }
    };
    void consumePending();
    void listenForIncomingBooks(() => { void consumePending(); }).then((handle) => {
      listener = handle;
    });
    return () => {
      disposed = true;
      void listener?.remove();
    };
  // The native bridge is subscribed once per repository lifecycle. Mutable callbacks read current state through stateRef.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repositoryReady]);

  useEffect(() => {
    if (!importJobs.some((job) => job.status === "done" || job.status === "cancelled")) return;
    const timeout = window.setTimeout(() => {
      setImportJobs((current) => current.filter((job) => job.status === "reading" || job.status === "processing" || job.status === "error"));
    }, 4500);
    return () => window.clearTimeout(timeout);
  }, [importJobs]);

  return { fileInputRef, importControllersRef, importJobs, setImportJobs, updateImportJob, importFiles, openFileImporter, importReceivedFile, importNativeStreamed };
}
