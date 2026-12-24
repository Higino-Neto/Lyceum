import type { SessionPdfData } from "../../../../types/ReadingTypes";
import type { BookPagesMode } from "../book-pages/useBookPages";
import type { TextLook } from "../book-pages/LookPanel";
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
  text?: TextLook;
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
