import type { SessionPdfData } from "../../../../types/ReadingTypes";
import type { BookPagesMode } from "../book-pages/useBookPages";
import type { AppearanceControl } from "./bar/ReaderBar";
import PdfJsViewer from "./PdfJsViewer";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";

interface ViewerProps {
  fileHash: string;
  fileName?: string;
  filePath?: string;
  hasSessionStarted: boolean;
  hasSessionFinished: boolean;
  onTotalBookPages: (totalBookPages: number) => void;
  onReadingInfo: (data: SessionPdfData) => void;
  chromeless?: boolean;
  /** Pages of a book that is not a PDF. */
  pages?: BookPagesMode;
  appearance?: AppearanceControl;
}

export default function Viewer({
  ...props
}: ViewerProps) {
  const [showChapters, setShowChapters] = useLocalStorage<boolean>(
    "pdf-chapters-open",
    false,
  );

  return (
    <PdfJsViewer
      {...props}
      showChapters={showChapters}
      onToggleChapters={() => setShowChapters((value) => !value)}
      onCloseChapters={() => setShowChapters(false)}
    />
  );
}
