import { BookOpenText, GraduationCap, Languages } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { getActiveLocale, useTranslation } from "../../i18n";
import { LOCAL_USER_ID } from "../../features/language-learning/learningClient";
import { getCurrentSession } from "../../lib/supabaseAuth";
import { useMobileApp } from "../app/appContext";
import { canReadAsLyceum } from "../learning/learningSupport";
import { BookCover } from "../ui/BookCover";
import { Button, EmptyState, SectionHeader, TopAppBar } from "../ui/components";
import { writeDueReviewCount } from "./learnState";

const MobileVocabularyPanel = lazy(() => import("../learning/MobileVocabularyPanel"));

interface LanguageSummary { language: string; known: number; learning: number; due: number }

function languageName(code: string) {
  try {
    return new Intl.DisplayNames([getActiveLocale()], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Aprender: vocabulary per language, reviews due, and the books being read
 * in learning mode. Always present; explains itself before any vocabulary.
 */
export default function LearnScreen() {
  const { t } = useTranslation();
  const { state, openBook, setTab } = useMobileApp();
  const [summary, setSummary] = useState<LanguageSummary[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await getCurrentSession().catch(() => null);
      const userId = session?.user.id ?? LOCAL_USER_ID;
      const runtime = await import("../learning/learningRuntime");
      const [counts, reviews] = await Promise.all([
        runtime.vocabularySummary(userId).catch(() => []),
        runtime.getMobileLearningClient(userId).listReviewItems().catch(() => []),
      ]);
      const now = new Date().toISOString();
      const due = new Map<string, number>();
      for (const item of reviews) if (item.dueAt <= now) due.set(item.language, (due.get(item.language) ?? 0) + 1);
      const totalDue = [...due.values()].reduce((sum, value) => sum + value, 0);
      writeDueReviewCount(totalDue);
      if (!cancelled) setSummary(counts.map((entry) => ({ ...entry, due: due.get(entry.language) ?? 0 })));
    })();
    return () => { cancelled = true; };
  }, []);

  const learningBooks = useMemo(() => state.books
    .filter((book) => book.lastReaderMode === "learning")
    .sort((a, b) => String(b.lastOpenedAt).localeCompare(String(a.lastOpenedAt))), [state.books]);
  const candidates = useMemo(() => state.books.filter((book) => canReadAsLyceum(book) && book.textQuality !== "low" && book.lastReaderMode !== "learning").slice(0, 6), [state.books]);
  const totalDue = summary?.reduce((sum, entry) => sum + entry.due, 0) ?? 0;

  return (
    <div data-testid="learn-ready">
      <TopAppBar large title={t("mobile:m3.learn.title")} />
      <div className="m-screen space-y-3">
        {summary === null ? (
          <div className="m-skeleton h-28 rounded-[22px]" />
        ) : summary.length === 0 ? (
          <EmptyState icon={GraduationCap} title={t("mobile:m3.learn.introTitle")} body={t("mobile:m3.learn.introBody")}
            action={candidates[0] ? <Button onClick={() => openBook(candidates[0].id, "learning")}>{t("mobile:m3.learn.tryWith", { title: candidates[0].title })}</Button> : <Button variant="tonal" onClick={() => setTab("library")}>{t("mobile:m3.home.openLibrary")}</Button>} />
        ) : (
          <>
            {totalDue > 0 && (
              <div className="m-card m-card--pad">
                <p className="m-subtitle">{t("mobile:m3.home.reviewTitle", { count: totalDue })}</p>
                <p className="m-caption mt-1">{t("mobile:m3.learn.reviewHint")}</p>
              </div>
            )}
            <div className="m-card">
              {summary.map((entry) => (
                <div key={entry.language} className="m-list-item">
                  <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-primary-muted text-primary"><Languages size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium capitalize">{languageName(entry.language)}</span>
                    <span className="m-caption m-num block">{t("mobile:m3.learn.counts", { known: entry.known, learning: entry.learning })}</span>
                  </span>
                  {entry.due > 0 && <span className="m-badge">{t("mobile:m3.learn.due", { count: entry.due })}</span>}
                </div>
              ))}
            </div>
          </>
        )}

        {learningBooks.length > 0 && (
          <section className="m-section">
            <SectionHeader title={t("mobile:m3.learn.books")} />
            <div className="m-card">
              {learningBooks.slice(0, 8).map((book) => (
                <button key={book.id} type="button" className="m-list-item w-full text-left" onClick={() => openBook(book.id, "learning")}>
                  <BookCover book={book} className="w-10 flex-none !rounded-md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">{book.title}</span>
                    <span className="m-caption block">{t("mobile:m3.learn.continue")}</span>
                  </span>
                  <BookOpenText size={18} className="text-foreground-subtle" aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="m-section">
          <SectionHeader title={t("mobile:m3.learn.vocabulary")} />
          <Suspense fallback={<div className="m-skeleton h-24 rounded-[22px]" />}>
            <MobileVocabularyPanel />
          </Suspense>
        </section>
      </div>
    </div>
  );
}
