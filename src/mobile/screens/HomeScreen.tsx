import { BookPlus, Flame, FolderSearch, GraduationCap, Play, UserRound } from "lucide-react";
import { memo, useMemo } from "react";
import { getActiveLocale, useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { readDailyGoal, useReadingRecords } from "../progress/useReadingRecords";
import { currentStreak, localDate } from "../sessions/sessionModel";
import type { MobileBook } from "../types";
import { BookCover } from "../ui/BookCover";
import { Button, EmptyState, ProgressBar, ProgressRing, SectionHeader } from "../ui/components";
import { readDueReviewCount } from "./learnState";

export function bookProgress(book: MobileBook) {
  if (book.fileType === "pdf" && book.totalPages > 1) return Math.min(1, book.currentPage / book.totalPages);
  return Math.min(1, (book.progressPercent ?? book.textScrollPercent ?? 0) / 100);
}

function greetingKey(hour: number) {
  if (hour < 5) return "mobile:m3.home.greetingNight" as const;
  if (hour < 12) return "mobile:m3.home.greetingMorning" as const;
  if (hour < 18) return "mobile:m3.home.greetingAfternoon" as const;
  return "mobile:m3.home.greetingEvening" as const;
}

const CoverRail = memo(function CoverRail({ books, onOpen, badge }: { books: MobileBook[]; onOpen: (id: string) => void; badge?: string }) {
  return (
    <div className="m-chips !gap-3 pb-1">
      {books.map((book) => (
        <button key={book.id} type="button" className="m-pressable w-[104px] flex-none text-left" onClick={() => onOpen(book.id)} data-testid="book-item" data-title={book.title}>
          <div className="relative">
            <BookCover book={book} />
            {badge && <span className="m-badge absolute left-1.5 top-1.5">{badge}</span>}
          </div>
          <p className="mt-2 line-clamp-2 text-[13px] font-medium leading-[17px]">{book.title}</p>
        </button>
      ))}
    </div>
  );
});

export default function HomeScreen() {
  const { t } = useTranslation();
  const { state, openBook, navigate, setTab, auth, importer } = useMobileApp();
  const { days } = useReadingRecords(auth.sessionEmail);
  const goal = readDailyGoal();
  const today = days.get(localDate(new Date()));
  const streak = currentStreak(days);
  const dueReviews = readDueReviewCount();

  const { current, recents, arrivals } = useMemo(() => {
    const opened = state.books.filter((book) => book.lastOpenedAt).sort((a, b) => String(b.lastOpenedAt).localeCompare(String(a.lastOpenedAt)));
    const active = opened.find((book) => book.readingStatus !== "finished") ?? opened[0];
    const weekAgo = new Date(Date.now() - 14 * 86_400_000).toISOString();
    return {
      current: active,
      recents: opened.filter((book) => book.id !== active?.id).slice(0, 10),
      arrivals: state.books.filter((book) => !book.lastOpenedAt && book.importedAt >= weekAgo).sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 10),
    };
  }, [state.books]);

  const progress = current ? bookProgress(current) : 0;
  const initial = auth.sessionEmail?.slice(0, 1).toUpperCase();

  return (
    <div data-testid="home-ready">
      <header className="m-appbar !pb-2">
        <div className="min-w-0 flex-1">
          <p className="m-caption">{new Intl.DateTimeFormat(getActiveLocale(), { weekday: "long", day: "numeric", month: "long" }).format(new Date())}</p>
          <h1 className="m-display">{t(greetingKey(new Date().getHours()))}</h1>
        </div>
        <button type="button" className="m-icon-btn m-icon-btn--filled !h-11 !w-11 text-[15px] font-bold" aria-label={t("mobile:m3.home.profile")} onClick={() => navigate({ name: "profile" })} data-testid="open-profile">
          {initial ?? <UserRound size={20} />}
        </button>
      </header>
      <div className="m-screen">
        {current ? (
          <section className="m-card m-card--pad mt-2" data-testid="continue-reading">
            <p className="m-overline">{t("mobile:m3.home.continue")}</p>
            <div className="mt-3 flex gap-4">
              <button type="button" className="m-pressable w-[92px] flex-none" onClick={() => openBook(current.id)} aria-label={current.title}>
                <BookCover book={current} eager />
              </button>
              <div className="flex min-w-0 flex-1 flex-col">
                <h2 className="m-subtitle line-clamp-2">{current.title}</h2>
                {current.author && <p className="m-caption mt-0.5 truncate">{current.author}</p>}
                <div className="mt-auto pt-3">
                  <p className="m-caption m-num mb-1.5">
                    {current.fileType === "pdf" && current.totalPages > 1
                      ? t("mobile:m3.home.pageOf", { page: current.currentPage, total: current.totalPages })
                      : t("mobile:m3.home.percent", { percent: Math.round(progress * 100) })}
                  </p>
                  <ProgressBar value={progress} label={t("mobile:m3.home.progressLabel")} />
                </div>
              </div>
            </div>
            <Button block className="mt-4" icon={Play} onClick={() => openBook(current.id)} data-testid="continue-button">{t("mobile:m3.home.continueButton")}</Button>
          </section>
        ) : state.books.length === 0 ? (
          <EmptyState
            icon={BookPlus}
            title={t("mobile:m3.home.emptyTitle")}
            body={t("mobile:m3.home.emptyBody")}
            testId="home-empty"
            action={<>
              <Button icon={FolderSearch} onClick={() => navigate({ name: "sources" })}>{t("mobile:m3.home.findBooks")}</Button>
              <Button variant="ghost" onClick={() => { void importer.pickFiles(); }}>{t("mobile:m3.home.pickFiles")}</Button>
            </>}
          />
        ) : (
          <section className="m-card m-card--pad mt-2">
            <p className="m-subtitle">{t("mobile:m3.home.pickFirstTitle")}</p>
            <p className="m-caption mt-1">{t("mobile:m3.home.pickFirstBody")}</p>
            <Button variant="tonal" small className="mt-3" onClick={() => setTab("library")}>{t("mobile:m3.home.openLibrary")}</Button>
          </section>
        )}

        <button type="button" className="m-card m-pressable mt-3 flex w-full items-center gap-4 p-4 text-left" onClick={() => setTab("progress")} data-testid="daily-goal">
          <ProgressRing value={(today?.minutes ?? 0) / goal} size={56} label={t("mobile:m3.home.goalLabel", { minutes: today?.minutes ?? 0, goal })}>
            <span className="m-num text-[13px] font-bold">{today?.minutes ?? 0}</span>
          </ProgressRing>
          <div className="min-w-0 flex-1">
            <p className="m-subtitle">{(today?.minutes ?? 0) >= goal ? t("mobile:m3.home.goalDone") : t("mobile:m3.home.goalProgress", { minutes: today?.minutes ?? 0, goal })}</p>
            <p className="m-caption mt-0.5 flex items-center gap-1">
              {streak > 0 ? <><Flame size={14} className="text-warning" aria-hidden="true" />{t("mobile:m3.home.streak", { count: streak })}</> : t("mobile:m3.home.noStreak")}
              {today && today.pages > 0 && <> · {t("mobile:m3.session.pagesCount", { count: today.pages })}</>}
            </p>
          </div>
        </button>

        {dueReviews > 0 && (
          <button type="button" className="m-card m-pressable mt-3 flex w-full items-center gap-4 p-4 text-left" onClick={() => setTab("learn")}>
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary-muted text-primary"><GraduationCap size={22} /></span>
            <span className="min-w-0 flex-1">
              <span className="m-subtitle block">{t("mobile:m3.home.reviewTitle", { count: dueReviews })}</span>
              <span className="m-caption block">{t("mobile:m3.home.reviewBody")}</span>
            </span>
          </button>
        )}

        {arrivals.length > 0 && (
          <section className="m-section">
            <SectionHeader title={t("mobile:m3.home.arrivals")} />
            <CoverRail books={arrivals} onOpen={openBook} badge={t("mobile:m3.home.new")} />
          </section>
        )}

        {recents.length > 0 && (
          <section className="m-section">
            <SectionHeader title={t("mobile:m3.home.recent")} action={<button type="button" className="m-btn m-btn--ghost m-btn--sm" onClick={() => setTab("library")}>{t("mobile:m3.home.seeAll")}</button>} />
            <CoverRail books={recents} onOpen={openBook} />
          </section>
        )}
      </div>
    </div>
  );
}
