import { lazy, memo, Suspense } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import type { DocumentTab } from "../../../../types/DocumentTab";
import type { SessionPdfData } from "../../../../types/ReadingTypes";
import { hasSettablePages } from "../../../../core/page-reader/look";
import { useOpensAsPages } from "../../../../features/feature-flags/betaFeatures";
import BookPagesViewer from "../book-pages/BookPagesViewer";
import EpubViewer from "../epub-reader/Viewer";
import LyceumLearningViewer from "../lyceum-reader/Viewer";
import PdfViewer from "../pdf-reader/Viewer";
import NewTabPage from "./NewTabPage";
import WebTabView from "./live/WebTabView";

const NotebookView = lazy(() => import("../../../../features/notes/ui/notebook/NotebookView"));

export interface PaneSession {
  hasSessionStarted: boolean;
  hasSessionFinished: boolean;
  onReadingInfo: (data: SessionPdfData) => void;
  onTotalBookPages: (pages: number) => void;
}

interface ReaderPaneProps {
  tab: DocumentTab;
  chromeless: boolean;
  session: PaneSession;
  onOpenFile: () => void;
}

/**
 * Tabs opened while the page reader was on may have no EPUB copy yet, so they
 * still go through its viewer after it is turned off.
 */
let openedAsPages = false;

/** Renders whatever one tab shows: a book viewer, the new tab page or a web page. */
function ReaderPane({ tab, chromeless, session, onOpenFile }: ReaderPaneProps) {
  const { t } = useTranslation();
  const opensAsPages = useOpensAsPages();

  if (tab.kind === "newtab") {
    return <NewTabPage tabId={tab.id} onOpenFile={onOpenFile} />;
  }

  if (tab.kind === "web") {
    return <WebTabView key={tab.id} tab={tab} session={session} />;
  }

  if (tab.kind === "notes") {
    return (
      <Suspense fallback={<div className="h-full bg-surface" />}>
        <NotebookView tabId={tab.id} />
      </Suspense>
    );
  }

  if (tab.loadError) {
    return (
      <div className="flex h-full items-center justify-center bg-surface px-6 text-center text-foreground-muted">
        <div className="space-y-2">
          <p className="text-base text-foreground">{t("reading:tabs.reopenFailed")}</p>
          <p className="text-sm text-foreground-subtle">{tab.loadError}</p>
        </div>
      </div>
    );
  }

  // An EPUB renders from its buffer when one came with the launch, otherwise
  // it streams from disk once the tab is resolved.
  const asPages = tab.fileType === "epub" && hasSettablePages(tab.filePath);
  const unopened = !tab.buffer && tab.isResolved === false;
  if (tab.isLoading || unopened || (asPages && opensAsPages === null)) {
    return (
      <div className="flex h-full items-center justify-center bg-surface text-foreground-subtle">
        <Loader2 size={20} className="animate-spin" aria-label={t("common:status.loading")} />
      </div>
    );
  }

  if (tab.fileType === "lyceum") {
    return (
      <LyceumLearningViewer
        key={tab.fileHash}
        fileHash={tab.fileHash}
        fileName={tab.fileName}
        filePath={tab.filePath}
        chromeless={chromeless}
      />
    );
  }

  openedAsPages ||= opensAsPages === true;
  if (asPages && (opensAsPages || openedAsPages)) {
    return <BookPagesViewer key={`${tab.fileHash}:${opensAsPages}`} tab={tab} chromeless={chromeless} session={session} usual={!opensAsPages} />;
  }

  if (tab.fileType === "epub") {
    return (
      <EpubViewer
        key={tab.fileHash}
        epubData={tab.buffer}
        fileHash={tab.fileHash}
        fileName={tab.fileName}
        filePath={tab.filePath}
        chromeless={chromeless}
      />
    );
  }

  return (
    <PdfViewer
      key={tab.fileHash}
      fileHash={tab.fileHash}
      fileName={tab.fileName}
      filePath={tab.filePath}
      chromeless={chromeless}
      {...session}
    />
  );
}

export default memo(ReaderPane);
