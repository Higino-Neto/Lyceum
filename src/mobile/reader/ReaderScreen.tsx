import { ArrowLeft, FileQuestion } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { loadMobileBookBytes } from "../bookFileStorage";
import { bookFileUrl } from "../library/bookFiles";
import { recordSession } from "../sessions/sessionService";
import { CHARS_PER_PAGE, createSessionTracker, isMeaningfulSession, type SessionTracker, type TrackerSnapshot } from "../sessions/sessionTracker";
import type { MobileBook } from "../types";
import { Button, EmptyState } from "../ui/components";

const PdfReader = lazy(() => import("./pdf/PdfReader"));
const EpubPane = lazy(() => import("../EpubPane"));
const TextPane = lazy(() => import("../TextPane"));
const MobileLearningReader = lazy(() => import("../learning/MobileLearningReader"));

import { OPEN_SESSION_KEY } from "./sessionRecovery";

/** Pages for progress maths in reflowable books (EPUB/TXT have no fixed pages). */
export function estimatedPages(book: Pick<MobileBook, "fileType" | "totalPages" | "fileSize">) {
  if (book.fileType === "pdf") return Math.max(1, book.totalPages);
  if (book.totalPages > 1) return book.totalPages;
  const bytes = book.fileSize ?? 0;
  return Math.max(10, Math.round(book.fileType === "txt" ? bytes / CHARS_PER_PAGE : bytes / 2500));
}

export function readerPosition(book: MobileBook) {
  if (book.fileType === "pdf") return book.currentPage;
  const percent = book.fileType === "txt" ? book.textScrollPercent ?? book.progressPercent ?? 0 : book.progressPercent ?? 0;
  return Math.floor((percent / 100) * estimatedPages(book));
}

/**
 * Full-screen reader for every format. It owns the automatic session: the
 * tracker starts when the book opens, follows page changes and interactions,
 * pauses with the screen off, and the session is saved when the reader closes
 * (the summary sheet then offers Undo/Edit).
 */
export default function ReaderScreen({ bookId, mode }: { bookId: string; mode: "reader" | "learning" }) {
  const { t } = useTranslation();
  const { state, setState, goBack, openBook, flush, showSessionSummary } = useMobileApp();
  const book = state.books.find((item) => item.id === bookId);
  const bookRef = useRef(book);
  bookRef.current = book;
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const trackerRef = useRef<SessionTracker | null>(null);
  if (!trackerRef.current && book) trackerRef.current = createSessionTracker({ startPosition: readerPosition(book) });

  useEffect(() => {
    if (!book) return;
    let cancelled = false;
    void bookFileUrl(book).then((value) => { if (!cancelled) setUrl(value ?? null); }).catch(() => { if (!cancelled) setUrl(null); });
    return () => { cancelled = true; };
    // The file location does not change while the book is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId]);

  // Interactions and screen state feed the session tracker.
  useEffect(() => {
    const tracker = trackerRef.current;
    if (!tracker) return undefined;
    const onActivity = () => tracker.activity();
    const persistOpen = () => {
      const current = bookRef.current;
      if (current) localStorage.setItem(OPEN_SESSION_KEY, JSON.stringify({ snapshot: tracker.snapshot(), book: { id: current.id, title: current.title, category: current.category } }));
    };
    const onVisibility = () => {
      const hidden = document.visibilityState === "hidden";
      tracker.hidden(hidden);
      if (hidden) {
        persistOpen();
        void flush();
      }
    };
    window.addEventListener("pointerdown", onActivity, { passive: true, capture: true });
    window.addEventListener("keydown", onActivity, { capture: true });
    window.addEventListener("wheel", onActivity, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pointerdown", onActivity, { capture: true });
      window.removeEventListener("keydown", onActivity, { capture: true });
      window.removeEventListener("wheel", onActivity, { capture: true });
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flush]);

  // Closing the reader (any path) saves the session.
  useEffect(() => () => {
    const tracker = trackerRef.current;
    const current = bookRef.current;
    localStorage.removeItem(OPEN_SESSION_KEY);
    void flush();
    if (!tracker || !current) return;
    const snapshot = tracker.snapshot();
    if (!isMeaningfulSession(snapshot)) return;
    void recordSession(snapshot, { id: current.id, title: current.title, category: current.category }).then(showSessionSummary);
  }, [flush, showSessionSummary]);

  const patchBook = useCallback((patch: Partial<MobileBook>) => {
    setState((current) => ({ ...current, books: current.books.map((item) => (item.id === bookId ? { ...item, ...patch } : item)) }));
  }, [bookId, setState]);

  const onPdfPage = useCallback((page: number, total?: number) => {
    trackerRef.current?.position(page);
    const current = bookRef.current;
    const totalPages = Math.max(total ?? current?.totalPages ?? 1, page);
    patchBook({ currentPage: page, totalPages, progressPercent: Math.round((page / totalPages) * 100), lastOpenedAt: new Date().toISOString(), ...(page >= totalPages && totalPages > 1 ? { readingStatus: "finished" as const } : {}) });
  }, [patchBook]);

  const onReflowProgress = useCallback((percent: number, patch: Partial<MobileBook>) => {
    const current = bookRef.current;
    if (current) trackerRef.current?.position(Math.floor((percent / 100) * estimatedPages(current)));
    patchBook({ ...patch, progressPercent: percent, lastOpenedAt: new Date().toISOString() });
  }, [patchBook]);

  if (!book) return <EmptyState icon={FileQuestion} title={t("mobile:m3.reader.notFound")} action={<Button onClick={goBack}>{t("mobile:m3.actions.back")}</Button>} />;

  if (url === null) {
    return (
      <div className="m-app grid min-h-[100dvh] place-items-center p-6">
        <EmptyState icon={FileQuestion} title={t("mobile:m3.reader.fileMissing")} body={t("mobile:m3.reader.fileMissingBody", { title: book.title })} testId="reader-missing"
          action={<Button icon={ArrowLeft} variant="tonal" onClick={goBack}>{t("mobile:m3.actions.back")}</Button>} />
      </div>
    );
  }

  const fallback = <div className="grid min-h-[100dvh] place-items-center bg-background"><div className="m-skeleton h-[70dvh] w-[86vw] rounded-md" /></div>;
  if (!url) return fallback;

  return (
    <div className="fixed inset-0 z-[35] bg-background" data-testid="reader-screen">
      <Suspense fallback={fallback}>
        {mode === "learning" ? (
          <MobileLearningReader key={book.id} book={book} loadBytes={() => loadMobileBookBytes(book)} onBack={goBack} onOpenOriginal={() => openBook(book.id, "reader")} />
        ) : book.fileType === "pdf" ? (
          <PdfReader
            key={book.id}
            book={book}
            url={url}
            onPage={onPdfPage}
            onZoom={(currentZoom) => patchBook({ currentZoom })}
            onRotation={(pdfRotation) => patchBook({ pdfRotation })}
            onClose={goBack}
            onLearn={book.textQuality === "low" ? undefined : () => openBook(book.id, "learning")}
          />
        ) : book.fileType === "epub" ? (
          <div className="h-dvh w-full">
            <EpubPane
              key={book.id}
              bookId={book.id}
              dataUrl={url}
              location={book.epubLocation}
              bookTitle={book.title}
              onLocationChange={(location, progressPercent) => onReflowProgress(progressPercent, { epubLocation: location })}
              onBack={goBack}
              onLearn={() => openBook(book.id, "learning")}
            />
          </div>
        ) : (
          <div className="h-dvh overflow-y-auto">
            <TextPane
              key={book.id}
              bookId={book.id}
              dataUrl={url}
              initialOffset={book.textOffset}
              initialProgress={book.textScrollPercent || 0}
              onLearn={() => openBook(book.id, "learning")}
              onProgress={(progressPercent, textOffset) => onReflowProgress(progressPercent, { textOffset, textScrollPercent: progressPercent })}
            />
          </div>
        )}
      </Suspense>
    </div>
  );
}
