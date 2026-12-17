import { useCallback, useEffect, useRef } from "react";
import { translate } from "../../i18n";
import { importBookNative } from "../library/importBooks";
import { runBookIntake } from "../library/bookIntake";
import { bookFileUrl } from "../library/bookFiles";
import { LyceumFiles, supportsNativeFiles } from "../platform/nativeFiles";
import type { MobileBook, MobileLibraryState, MobileSourceFolder } from "../types";
import { alreadyKnown, diffFolder, needsCoverExtraction, type ScannedFile } from "./folderScan";

interface Options {
  ready: boolean;
  stateRef: React.MutableRefObject<MobileLibraryState>;
  setState: React.Dispatch<React.SetStateAction<MobileLibraryState>>;
  notify: (message: string) => void;
}

const listeners = new Set<() => void>();
let rescanRequest: ((sourceId?: string) => Promise<number>) | null = null;

/** Rescans one or all path-based source folders now; resolves to books added. */
export function rescanSourceFolders(sourceId?: string) {
  return rescanRequest ? rescanRequest(sourceId) : Promise.resolve(0);
}

export function onSourceScanFinished(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Keeps folders read by path (All files access) in step with the disk: an
 * incremental rescan at start-up and whenever a watched folder changes.
 * New books are added by reference (the file stays where it is).
 */
export function useSourceFolderSync({ ready, stateRef, setState, notify }: Options) {
  const running = useRef<Promise<number> | null>(null);

  // Covers and metadata come after the books are listed, one at a time, so a
  // large folder appears quickly and the UI never waits for rendering.
  const extractCovers = useCallback(async (books: MobileBook[]) => {
    for (const book of books) {
      const url = await bookFileUrl(book).catch(() => undefined);
      if (!url) continue;
      const patch = await runBookIntake(book, url);
      setState((current) => ({ ...current, books: current.books.map((item) => (item.id === book.id ? { ...item, ...patch, title: patch.title && item.title === book.title ? patch.title : item.title } : item)) }));
      await new Promise((resolve) => window.setTimeout(resolve, 120));
    }
  }, [setState]);

  const scanOne = useCallback(async (source: MobileSourceFolder) => {
    if (!source.path) return [] as MobileBook[];
    const { files } = await LyceumFiles.listBooks({ root: source.path, maxDepth: 12, maxFiles: 10000 });
    const scanned: ScannedFile[] = files;
    const diff = diffFolder(stateRef.current.books, scanned, source.id);
    const repaths = new Map<string, Partial<MobileBook>>();
    for (const { book, file } of [...diff.moved, ...diff.restored]) repaths.set(book.id, { sourceUri: file.path, missing: false, sourceModifiedAt: file.modifiedAt, sourceRelativePath: file.path.slice(source.path.length + 1) });
    for (const { book, file } of diff.changed) repaths.set(book.id, { fileSize: file.size, sourceModifiedAt: file.modifiedAt, thumbnailExtractAttempted: false });
    for (const book of diff.missing) repaths.set(book.id, { missing: true });

    const added: MobileBook[] = [];
    for (const file of diff.added) {
      if (alreadyKnown([...stateRef.current.books, ...added], file)) continue;
      try {
        const outcome = await importBookNative({ uri: file.path, name: file.name, size: file.size, modifiedAt: file.modifiedAt }, {
          existing: [...stateRef.current.books, ...added],
          byReference: true,
          sourceFolderId: source.id,
          sourceRelativePath: file.path.slice(source.path.length + 1),
        });
        if (outcome.status === "imported") added.push(outcome.book);
      } catch {
        /* unreadable or unsupported file: skipped, the scan goes on */
      }
    }
    setState((current) => ({
      ...current,
      books: [...added, ...current.books.map((book) => (repaths.has(book.id) ? { ...book, ...repaths.get(book.id) } : book))],
      sourceFolders: current.sourceFolders.map((item) => (item.id === source.id ? { ...item, lastImportedAt: new Date().toISOString(), lastFileCount: files.length } : item)),
    }));
    if (added.length) void extractCovers(added);
    return added;
  }, [extractCovers, setState, stateRef]);

  const rescan = useCallback((sourceId?: string): Promise<number> => {
    if (running.current) return running.current;
    const task = (async () => {
      let total = 0;
      let first: MobileBook | undefined;
      for (const source of stateRef.current.sourceFolders) {
        if (!source.path || (sourceId && source.id !== sourceId)) continue;
        try {
          const added = await scanOne(source);
          total += added.length;
          first ??= added[0];
        } catch {
          /* folder unavailable (permission revoked, card removed) */
        }
      }
      if (total > 0 && first) {
        const book = first;
        notify(total === 1 ? translate("mobile:m3.sources.foundOne", { title: book.title }) : translate("mobile:m3.sources.foundMany", { count: total }));
      }
      for (const listener of listeners) listener();
      return total;
    })().finally(() => { running.current = null; });
    running.current = task;
    return task;
  }, [notify, scanOne, stateRef]);

  useEffect(() => {
    rescanRequest = rescan;
    return () => { if (rescanRequest === rescan) rescanRequest = null; };
  }, [rescan]);

  useEffect(() => {
    if (!ready || !supportsNativeFiles()) return undefined;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    let timer: number | undefined;
    const start = window.setTimeout(async () => {
      // Books that never got a real cover (added before covers were read, or
      // while the file was unavailable) get one now, quietly, a few at a time.
      const coverless = stateRef.current.books.filter(needsCoverExtraction).slice(0, 24);
      if (coverless.length) void extractCovers(coverless);
      const access = await LyceumFiles.storageAccess().catch(() => ({ granted: false }));
      if (disposed || !access.granted) return;
      void rescan();
      const watched = stateRef.current.sourceFolders.filter((source) => source.path && source.watch !== false).map((source) => source.path as string);
      if (!watched.length) return;
      await LyceumFiles.watch({ paths: watched }).catch(() => undefined);
      handle = await LyceumFiles.addListener("folderChanged", () => {
        window.clearTimeout(timer);
        // A download writes in bursts: wait until it settles.
        timer = window.setTimeout(() => { void rescan(); }, 2500);
      });
    }, 4000);
    return () => {
      disposed = true;
      window.clearTimeout(start);
      window.clearTimeout(timer);
      void handle?.remove();
    };
  }, [extractCovers, ready, rescan, stateRef]);
}
