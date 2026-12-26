import { useCallback, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { BookOpen } from "lucide-react";
import WindowControls from "../../components/WindowControls";
import { TabProvider, useTabContext, type InitialTabData } from "../../contexts/TabContext";
import { useReaderImmersive } from "../../features/reader-tabs/readerChrome";
import { useTranslation } from "../../i18n";
import type { FileType } from "../../types/DocumentTab";
import { ReadingWorkspace } from "./ReadingPage";
import { tabTitle } from "./components/browser/tabVisuals";

const FILE_TYPES: FileType[] = ["pdf", "epub", "lyceum"];

/** Slim, draggable window bar: the active book's title and the window buttons. */
function ReaderWindowBar() {
  const { t } = useTranslation();
  const { activeTab } = useTabContext();
  const title = activeTab ? tabTitle(activeTab, t("tabs:newTab"), t("notes:notebook.title")) : "Lyceum";

  return (
    <div
      className="flex h-8 flex-shrink-0 select-none items-center justify-between bg-background"
      data-window-bar
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 text-xs text-foreground-muted">
        <BookOpen size={14} className="flex-shrink-0 text-primary" />
        <span className="truncate">{title}</span>
      </div>
      <div className="h-8 overflow-hidden [&_button]:h-8">
        <WindowControls />
      </div>
    </div>
  );
}

/**
 * A detached reading window (`/reader-window`): only a window bar and the
 * reading workspace — no sidebar, dashboard dialogs or background jobs.
 * Closing its last tab closes the window.
 */
export default function ReaderWindowPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const immersive = useReaderImmersive();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const initialTab = useMemo<InitialTabData | null>(() => {
    const fileHash = params.get("fileHash");
    const fileType = params.get("fileType") as FileType | null;
    if (!fileHash || !fileType || !FILE_TYPES.includes(fileType)) return null;
    return {
      fileHash,
      fileName: params.get("fileName") || t("reading:unnamedBook"),
      fileType,
      filePath: params.get("filePath") || undefined,
      libraryDocumentId: params.get("libraryDocumentId") || undefined,
      pdfRenderer: "pdfjs",
      source: params.get("source") === "library" ? "library" : "local",
    };
    // Read once: the window is created for one book.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const closeWindow = useCallback(() => {
    void window.api?.windowClose();
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <TabProvider scope="detached" initialTab={initialTab}>
        {!immersive && <ReaderWindowBar />}
        <div className="min-h-0 flex-1">
          <ReadingWorkspace onEmptyTabs={closeWindow} />
        </div>
      </TabProvider>
    </div>
  );
}
