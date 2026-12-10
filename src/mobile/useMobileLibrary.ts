import { useEffect, useRef, useState } from "react";
import { translate } from "../i18n";
import toast from "react-hot-toast";
import { emptyMobileState } from "./storage";
import { openLibraryStore, type LibraryStore } from "./data/libraryStore";
import { createLibraryPersister, type LibraryPersister } from "./data/persistence";
import type { MobileLibraryState } from "./types";

let storePromise: Promise<LibraryStore> | null = null;
/** Opened once per app start; also used by services outside React. */
export function getLibraryStore() {
  if (!storePromise) storePromise = openLibraryStore();
  return storePromise;
}

/**
 * Library state for the app. It is loaded from the local database and every
 * change is written back per record, debounced, and flushed when the app goes
 * to the background so nothing is lost if Android kills it.
 */
export function useMobileLibrary() {
  const [state, setState] = useState<MobileLibraryState>(() => emptyMobileState());
  const stateRef = useRef(state);
  const persisterRef = useRef<LibraryPersister | null>(null);
  const [repositoryReady, setRepositoryReady] = useState(false);
  const [store, setStore] = useState<LibraryStore | null>(null);
  stateRef.current = state;

  useEffect(() => {
    if (repositoryReady) persisterRef.current?.schedule(state);
  }, [repositoryReady, state]);

  useEffect(() => {
    let cancelled = false;
    void getLibraryStore().then((opened) => {
      if (cancelled) return;
      persisterRef.current = createLibraryPersister({
        initial: opened.initial,
        write: opened.write,
        onError: (error) => {
          console.error("[mobile-storage] persist failed", error);
          toast.error(translate("mobile:errors.saveLocalFailed"), { id: "mobile-storage-error" });
        },
      });
      stateRef.current = opened.initial;
      setStore(opened);
      setState(opened.initial);
      setRepositoryReady(true);
    });
    const flush = () => { void persisterRef.current?.flush(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const flush = () => persisterRef.current?.flush() ?? Promise.resolve();
  return { state, setState, stateRef, repositoryReady, store, flush };
}
