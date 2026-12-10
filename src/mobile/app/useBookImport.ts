import { useCallback, useEffect, useRef, useState } from "react";
import { translate } from "../../i18n";
import { acknowledgeNativeBook, getPendingNativeBooks, listenForIncomingBooks, pickNativeBooks, supportsNativeIncomingBooks } from "../incomingBooksBridge";
import { importBookNative, UnsupportedBookError, type ImportSource } from "../library/importBooks";
import { LyceumFiles, supportsNativeFiles } from "../platform/nativeFiles";
import { createBookFromFile, inferFileType, readFileAsDataUrl } from "../storage";
import { getStoredBookPatch, writeMobileBookFile } from "../bookFileStorage";
import { hashMobileFile } from "../mobileBackup";
import type { MobileBook, MobileLibraryState } from "../types";
import { humanizeError } from "../ui/humanError";

export interface ImportJob {
  id: string;
  name: string;
  progress: number;
  status: "running" | "done" | "duplicate" | "error" | "cancelled";
  message?: string;
  bookId?: string;
}

interface Options {
  stateRef: React.MutableRefObject<MobileLibraryState>;
  ready: boolean;
  setState: React.Dispatch<React.SetStateAction<MobileLibraryState>>;
  onOpen: (bookId: string) => void;
  notify: (message: string, action?: { label: string; run: () => void }) => void;
}

async function blobToBase64(blob: Blob) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

/**
 * Adding books: the system picker, "Open with" / share intents and books sent
 * from other devices. Each file streams natively into app storage; the UI only
 * shows progress. New books appear at once and get covers in the background.
 */
export function useBookImport({ stateRef, ready, setState, onOpen, notify }: Options) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const inFlight = useRef(new Set<string>());
  const patchJob = (id: string, patch: Partial<ImportJob>) => setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...patch } : job)));

  const importSources = useCallback(async (sources: ImportSource[], options: { openFirst?: boolean; acknowledge?: (source: ImportSource) => Promise<void> } = {}) => {
    const added: MobileBook[] = [];
    let duplicate: MobileBook | null = null;
    for (const source of sources) {
      if (inFlight.current.has(source.uri)) continue;
      inFlight.current.add(source.uri);
      const id = `job_${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const controller = new AbortController();
      controllers.current.set(id, controller);
      setJobs((current) => [...current.filter((job) => job.status === "running"), { id, name: source.name, progress: 0, status: "running" }]);
      try {
        const outcome = await importBookNative(source, {
          existing: [...stateRef.current.books, ...added],
          signal: controller.signal,
          onProgress: (fraction) => patchJob(id, { progress: Math.round(fraction * 100) }),
        });
        if (outcome.status === "duplicate") {
          duplicate = outcome.existing;
          patchJob(id, { status: "duplicate", progress: 100, bookId: outcome.existing.id, message: translate("mobile:m3.import.alreadyInLibrary") });
        } else {
          added.push(outcome.book);
          setState((current) => ({ ...current, books: [outcome.book, ...current.books] }));
          patchJob(id, { status: "done", progress: 100, bookId: outcome.book.id });
        }
        await options.acknowledge?.(source);
      } catch (error) {
        const cancelled = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
        patchJob(id, {
          status: cancelled ? "cancelled" : "error",
          message: cancelled ? translate("mobile:m3.import.cancelled") : error instanceof UnsupportedBookError ? translate("mobile:m3.import.unsupported") : humanizeError(error),
        });
        if (!cancelled) await options.acknowledge?.(source).catch(() => undefined);
      } finally {
        controllers.current.delete(id);
        inFlight.current.delete(source.uri);
      }
    }
    if (added.length) {
      notify(added.length === 1 ? translate("mobile:m3.import.addedOne", { title: added[0].title }) : translate("mobile:m3.import.addedMany", { count: added.length }),
        options.openFirst ? undefined : { label: translate("mobile:m3.actions.open"), run: () => onOpen(added[0].id) });
      if (options.openFirst) onOpen(added[0].id);
    } else if (duplicate) {
      const existing = duplicate as MobileBook;
      if (options.openFirst) onOpen(existing.id);
      else notify(translate("mobile:m3.import.duplicate", { title: existing.title }), { label: translate("mobile:m3.actions.open"), run: () => onOpen(existing.id) });
    }
    return added;
  }, [notify, onOpen, setState, stateRef]);

  /** Browser preview only: files from an <input type=file>. */
  const importWebFiles = useCallback(async (files: File[]) => {
    for (const file of files) {
      if (!inferFileType(file)) continue;
      const dataUrl = await readFileAsDataUrl(file);
      const book = { ...createBookFromFile(file, dataUrl), contentHash: await hashMobileFile(file) };
      if (stateRef.current.books.some((item) => item.contentHash === book.contentHash)) continue;
      const storagePath = await writeMobileBookFile(book, dataUrl).catch(() => undefined);
      const saved = { ...book, ...getStoredBookPatch(book, file, dataUrl, storagePath) };
      setState((current) => ({ ...current, books: [saved, ...current.books] }));
    }
  }, [setState, stateRef]);

  const pickFiles = useCallback(async () => {
    if (!supportsNativeFiles()) {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = ".pdf,.epub,.txt,.docx";
      input.onchange = () => { void importWebFiles(Array.from(input.files ?? [])); };
      input.click();
      return;
    }
    try {
      const picked = await pickNativeBooks();
      await importSources(picked.map((file) => ({ uri: file.uri, name: file.name, size: file.size, mimeType: file.mimeType })));
    } catch (error) {
      if (!/cancel/i.test(String(error))) notify(humanizeError(error));
    }
  }, [importSources, importWebFiles, notify]);

  /** A book sent from another device (device sync). */
  const importReceivedFile = useCallback(async (file: File): Promise<"imported" | "duplicate" | "failed"> => {
    if (!supportsNativeFiles()) {
      await importWebFiles([file]);
      return "imported";
    }
    try {
      const temp = `cache-import/${Date.now()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
      const written = await LyceumFiles.writeBase64({ path: temp, data: await blobToBase64(file) });
      const before = stateRef.current.books.length;
      await importSources([{ uri: written.path, name: file.name, size: file.size, mimeType: file.type }]);
      await LyceumFiles.remove({ path: temp }).catch(() => undefined);
      return stateRef.current.books.length > before ? "imported" : "duplicate";
    } catch {
      return "failed";
    }
  }, [importSources, importWebFiles, stateRef]);

  // "Open with" and "Share to Lyceum": import and open right away.
  useEffect(() => {
    if (!ready || !supportsNativeIncomingBooks()) return undefined;
    let disposed = false;
    let listener: { remove: () => Promise<void> } | undefined;
    const consume = async () => {
      try {
        const pending = await getPendingNativeBooks();
        if (disposed || !pending.length) return;
        await importSources(pending.map((file) => ({ uri: file.uri, name: file.name, size: file.size, mimeType: file.mimeType })), {
          openFirst: true,
          acknowledge: (source) => acknowledgeNativeBook(source.uri),
        });
      } catch (error) {
        if (!disposed) notify(humanizeError(error));
      }
    };
    void consume();
    void listenForIncomingBooks(() => { void consume(); }).then((handle) => { listener = handle; });
    return () => {
      disposed = true;
      void listener?.remove();
    };
  }, [importSources, notify, ready]);

  useEffect(() => {
    if (!jobs.length || jobs.some((job) => job.status === "running")) return undefined;
    const timer = window.setTimeout(() => setJobs((current) => current.filter((job) => job.status === "error")), 3500);
    return () => window.clearTimeout(timer);
  }, [jobs]);

  return {
    jobs,
    pickFiles,
    importSources,
    importReceivedFile,
    cancel: (jobId: string) => controllers.current.get(jobId)?.abort(),
    clearFinished: () => setJobs((current) => current.filter((job) => job.status === "running")),
  };
}
