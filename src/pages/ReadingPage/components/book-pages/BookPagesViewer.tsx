import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import type { DocumentTab } from "../../../../types/DocumentTab";
import type { PaneSession } from "../browser/ReaderPane";
import EpubViewer from "../epub-reader/Viewer";
import PdfViewer from "../pdf-reader/Viewer";
import { EVT_DOCUMENT_READY, type PdfViewerEvent } from "../pdf-reader/pdfBridgeProtocol";
import type { TextLook } from "./LookPanel";
import { useBookPages, type BookPagesMode } from "./useBookPages";

interface BookPagesViewerProps {
  tab: DocumentTab;
  chromeless: boolean;
  session: PaneSession;
}

/** Shown only if there is something to wait for. */
function Waiting() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="flex h-full items-center justify-center bg-background text-foreground-subtle">
      {visible && <Loader2 size={20} className="animate-spin" aria-label={t("common:status.loading")} />}
    </div>
  );
}

/** The EPUB reader, for which some formats still need their copy made. */
function UsualReader({ tab, chromeless, onPages }: Pick<BookPagesViewerProps, "tab" | "chromeless"> & { onPages?: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"preparing" | "ready" | "failed">("preparing");
  const { fileHash, filePath } = tab;
  useEffect(() => {
    let current = true;
    void window.api.prepareUsualReader(fileHash, filePath).then((result) => {
      if (current) setState(result.success ? "ready" : "failed");
    });
    return () => {
      current = false;
    };
  }, [fileHash, filePath]);

  if (state === "preparing") return <Waiting />;
  if (state === "failed") {
    return (
      <div className="flex h-full items-center justify-center bg-surface px-6 text-center text-foreground">
        {t("reading:tabs.reopenFailed")}
      </div>
    );
  }
  return <EpubViewer epubData={tab.buffer} fileHash={fileHash} fileName={tab.fileName} filePath={filePath} chromeless={chromeless} onPages={onPages} />;
}

function Pages({ tab, chromeless, session, onUsualReader }: BookPagesViewerProps & { onUsualReader: () => void }) {
  const { changing, mode, look, changeLook, resetLook, pictures, sendLookState } = useBookPages(tab.fileHash, tab.filePath, onUsualReader);

  useEffect(() => {
    sendLookState();
  }, [look, sendLookState]);

  const pages = useMemo<BookPagesMode | null>(() => mode && {
    ...mode,
    handleEvent: (event: PdfViewerEvent) => {
      mode.handleEvent(event);
      if (event.type === "lyceum-pdfjs:ready" || event.type === EVT_DOCUMENT_READY) sendLookState();
    },
  }, [mode, sendLookState]);

  const text = useMemo<TextLook>(
    () => ({ look, pictures, changing, onChange: changeLook, onReset: resetLook, onUsualReader }),
    [changeLook, changing, look, onUsualReader, pictures, resetLook],
  );

  if (!pages) return <Waiting />;
  return <PdfViewer fileHash={tab.fileHash} fileName={tab.fileName} filePath={tab.filePath} chromeless={chromeless} pages={pages} text={text} {...session} />;
}

/**
 * A book that is not a PDF, read as pages in the PDF viewer. Falls back to the
 * EPUB reader by itself when the pages cannot be made, and on request.
 */
export default function BookPagesViewer(props: BookPagesViewerProps & { usual?: boolean }) {
  const [usual, setUsual] = useState(props.usual === true);
  const toUsual = useCallback(() => setUsual(true), []);
  const toPages = useCallback(() => setUsual(false), []);
  return usual ? <UsualReader tab={props.tab} chromeless={props.chromeless} onPages={props.usual ? undefined : toPages} /> : <Pages {...props} onUsualReader={toUsual} />;
}
