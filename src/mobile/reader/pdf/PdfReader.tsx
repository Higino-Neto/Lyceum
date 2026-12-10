import { useCallback, useRef } from "react";
import PdfPane from "../../PdfPane";
import type { MobileBook } from "../../types";

interface Props {
  book: MobileBook;
  url: string;
  onPage: (page: number, total?: number) => void;
  onZoom: (zoom: number) => void;
  onRotation: (rotation: number) => void;
  onClose: () => void;
  onLearn?: () => void;
}

/** Adapts a library book to the PDF engine (streamed by URL, never base64). */
export default function PdfReader({ book, url, onPage, onZoom, onRotation, onClose, onLearn }: Props) {
  const totalRef = useRef(book.totalPages);
  const page = useCallback((value: number) => onPage(value, totalRef.current), [onPage]);
  const count = useCallback((total: number) => {
    totalRef.current = total;
    if (total !== book.totalPages) onPage(Math.min(Math.max(1, book.currentPage), total), total);
  }, [book.currentPage, book.totalPages, onPage]);
  return (
    <PdfPane
      bookId={book.id}
      dataUrl={url}
      title={book.title}
      fileName={book.fileName}
      fileSize={book.fileSize}
      currentPage={book.currentPage}
      initialZoom={book.currentZoom}
      initialRotation={book.pdfRotation ?? 0}
      onRotationChange={onRotation}
      onPageChange={page}
      onPageCountChange={count}
      onZoomChange={onZoom}
      onClose={onClose}
      onLearn={onLearn}
    />
  );
}
