import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import type { DocumentTab } from "../../../../types/DocumentTab";
import type { PaneSession } from "../browser/ReaderPane";
import EpubViewer from "../epub-reader/Viewer";
import PdfViewer from "../pdf-reader/Viewer";
import { EVT_DOCUMENT_READY, type PdfViewerEvent } from "../pdf-reader/pdfBridgeProtocol";
import type { AppearanceControl } from "../pdf-reader/bar/ReaderBar";
import LookPanel from "./LookPanel";
import { useBookPages, type BookPagesMode } from "./useBookPages";

/** w-64 of LookPanel. */
const PANEL_WIDTH = 256;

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
  const { mode, look, changeLook, pictures, sendLookState } = useBookPages(tab.fileHash, tab.filePath, onUsualReader);
  const [panel, setPanel] = useState<{ left: number; top: number } | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const closedAt = useRef(0);
  const open = panel !== null;

  useEffect(() => {
    sendLookState();
  }, [look, sendLookState]);

  const closePanel = useCallback(() => {
    closedAt.current = performance.now();
    setPanel(null);
  }, []);

  const pages = useMemo<BookPagesMode | null>(() => mode && {
    ...mode,
    handleEvent: (event: PdfViewerEvent) => {
      mode.handleEvent(event);
      if (event.type === "lyceum-pdfjs:ready" || event.type === EVT_DOCUMENT_READY) sendLookState();
    },
  }, [mode, sendLookState]);

  const appearance = useMemo<AppearanceControl>(() => ({
    open,
    onToggle: (button) => {
      // The click on the button already closed the panel by taking the focus.
      if (performance.now() - closedAt.current < 300) return;
      const around = root.current?.getBoundingClientRect();
      if (!around) return;
      setPanel({
        left: Math.max(8, Math.min(button.right - around.left - PANEL_WIDTH, around.width - PANEL_WIDTH - 8)),
        top: button.bottom - around.top + 10,
      });
    },
  }), [open]);

  if (!pages) return <Waiting />;
  return (
    <div ref={root} className="relative h-full w-full">
      <PdfViewer fileHash={tab.fileHash} fileName={tab.fileName} filePath={tab.filePath} chromeless={chromeless} pages={pages} appearance={appearance} {...session} />
      {panel && !chromeless && (
        <LookPanel look={look} pictures={pictures} left={panel.left} top={panel.top} onChange={changeLook} onUsualReader={onUsualReader} onClose={closePanel} />
      )}
    </div>
  );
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
