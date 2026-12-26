import type { SessionPdfData } from "../../../../types/ReadingTypes";
import type { BookPagesMode } from "../book-pages/useBookPages";
import type { TextLook } from "../book-pages/LookPanel";
import PdfJsViewer from "./PdfJsViewer";
import { useCallback, useState } from "react";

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

/** Books with their chapters open, until the app closes: a book starts without them. */
const withChapters = new Set<string>();

export default function Viewer({
  ...props
}: ViewerProps) {
  const { fileHash } = props;
  const [showChapters, setShowChapters] = useState(() => withChapters.has(fileHash));
  const show = useCallback((value: boolean) => {
    if (value) withChapters.add(fileHash);
    else withChapters.delete(fileHash);
    setShowChapters(value);
  }, [fileHash]);

  return (
    <PdfJsViewer
      {...props}
      showChapters={showChapters}
      onToggleChapters={() => show(!showChapters)}
      onCloseChapters={() => show(false)}
    />
  );
}
