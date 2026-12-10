import { createContext, useContext } from "react";
import type { MobileRoute, MobileTabId, RouterAction, RouterState } from "../navigation/router";
import type { MobileBook, MobileLibraryState } from "../types";
import type { useMobileAuth } from "../useMobileAuth";
import type { useMobileUpdater } from "../useMobileUpdater";
import type { ImportJob } from "./useBookImport";
import type { ReadingSession } from "../sessions/sessionModel";
import type { ImportSource } from "../library/importBooks";

export interface MobileAppContextValue {
  state: MobileLibraryState;
  setState: React.Dispatch<React.SetStateAction<MobileLibraryState>>;
  flush: () => Promise<void>;
  router: RouterState;
  navigate: (route: MobileRoute) => void;
  dispatch: (action: RouterAction) => void;
  goBack: () => void;
  setTab: (tab: MobileTabId) => void;
  openBook: (bookId: string, mode?: "reader" | "learning") => void;
  updateBook: (bookId: string, patch: Partial<MobileBook>) => void;
  removeBooks: (bookIds: string[]) => Promise<void>;
  moveBooks: (bookIds: string[], folderId?: string) => void;
  importer: {
    jobs: ImportJob[];
    pickFiles: () => Promise<void>;
    cancel: (jobId: string) => void;
    clearFinished: () => void;
  };
  auth: ReturnType<typeof useMobileAuth>;
  updater: ReturnType<typeof useMobileUpdater>;
  isOnline: boolean;
  showSessionSummary: (session: ReadingSession) => void;
  /** Imports files by URI (system picker, shared files, SAF folders). */
  importSources: (sources: ImportSource[]) => Promise<MobileBook[]>;
}

export const MobileAppContext = createContext<MobileAppContextValue | null>(null);

export function useMobileApp() {
  const value = useContext(MobileAppContext);
  if (!value) throw new Error("MobileAppContext missing");
  return value;
}
