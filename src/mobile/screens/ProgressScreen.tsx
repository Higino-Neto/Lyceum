import { BookOpen, Clock, Flame, Pencil, Plus, Target, Trophy } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { getActiveLocale, useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { SessionEditSheet } from "../progress/SessionEditSheet";
import { formatDay } from "../progress/formatDay";
import { ManualEntrySheet } from "../progress/ManualEntrySheet";
import { readDailyGoal, saveDailyGoal, useReadingRecords } from "../progress/useReadingRecords";
import { currentStreak, heatmap, longestStreak, startOfMonth, startOfWeek, summarize, visibleSessions, type ReadingSession } from "../sessions/sessionModel";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, EmptyState, Fab, SegmentedControl, Stepper, TopAppBar } from "../ui/components";

const MobileLeaderboardScreen = lazy(() => import("../MobileLeaderboardScreen"));

type Segment = "summary" | "history" | "ranking";

function initialSegment(): Segment {
  const requested = sessionStorage.getItem("lyceum-progress-segment");
  sessionStorage.removeItem("lyceum-progress-segment");
  return requested === "ranking" || requested === "history" ? requested : "summary";
}

function Stat({ icon: Icon, value, label }: { icon: typeof Clock; value: string; label: string }) {
  return (
    <div className="m-card p-3">
      <Icon size={17} className="text-foreground-subtle" aria-hidden="true" />
      <p className="m-num mt-2 text-[22px] font-bold leading-7">{value}</p>
      <p className="m-caption">{label}</p>
    </div>
  );
}

function Heatmap({ cells }: { cells: ReturnType<typeof heatmap> }) {
  const { t } = useTranslation();
  const weeks: Array<typeof cells> = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  return (
    <div className="flex gap-[3px] overflow-x-auto pb-1" role="img" aria-label={t("mobile:m3.progress.heatmapLabel")}>
      {weeks.map((week, index) => (
        <div key={index} className="grid flex-none gap-[3px]">
          {week.map((cell) => (
            <span key={cell.date} className="block h-[13px] w-[13px] rounded-[3px]" style={{ background: cell.level ? `color-mix(in srgb, var(--primary) ${20 + cell.level * 20}%, var(--surface-muted))` : "var(--surface-muted)", opacity: cell.future ? 0 : 1 }} />
          ))}
        </div>
      ))}
    </div>
  );
}

function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest}` : `${hours} h`;
}

export default function ProgressScreen() {
  const { t } = useTranslation();
  const { auth, navigate } = useMobileApp();
  const [segment, setSegment] = useState<Segment>(initialSegment);
  const { sessions, days, remoteLoading } = useReadingRecords(auth.sessionEmail);
  const [editing, setEditing] = useState<ReadingSession | null>(null);
  const [adding, setAdding] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goal, setGoal] = useState(readDailyGoal);

  const now = new Date();
  const week = summarize(days, startOfWeek(now), now);
  const month = summarize(days, startOfMonth(now), now);
  const streak = currentStreak(days);
  const best = longestStreak(days);
  const grid = useMemo(() => heatmap(days, 17), [days]);
  const history = useMemo(() => {
    const groups = new Map<string, ReadingSession[]>();
    for (const session of visibleSessions(sessions).sort((a, b) => b.startedAt.localeCompare(a.startedAt))) {
      const list = groups.get(session.readingDate) ?? [];
      list.push(session);
      groups.set(session.readingDate, list);
    }
    return [...groups.entries()];
  }, [sessions]);

  const dayLabel = (date: string) => {
    const key = formatDay(date);
    return key === "today" ? t("mobile:m3.dates.today") : key === "yesterday" ? t("mobile:m3.dates.yesterday") : key;
  };

  return (
    <div data-testid="progress-ready">
      <TopAppBar large title={t("mobile:m3.progress.title")} />
      <div className="m-screen">
        <SegmentedControl<Segment> label={t("mobile:m3.progress.title")} value={segment} onChange={setSegment} options={[
          { value: "summary", label: t("mobile:m3.progress.summary") },
          { value: "history", label: t("mobile:m3.progress.history") },
          { value: "ranking", label: t("mobile:m3.progress.ranking") },
        ]} />

        {segment === "summary" && (
          <div className="mt-4 space-y-3">
            <div className="m-card m-card--pad">
              <div className="flex items-center justify-between">
                <p className="m-overline">{t("mobile:m3.progress.thisWeek")}</p>
                <button type="button" className="m-btn m-btn--ghost m-btn--sm" onClick={() => setGoalOpen(true)}><Target size={15} aria-hidden="true" />{t("mobile:m3.progress.goal", { minutes: goal })}</button>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <Stat icon={Clock} value={formatMinutes(week.minutes)} label={t("mobile:m3.progress.time")} />
                <Stat icon={BookOpen} value={String(week.pages)} label={t("mobile:m3.progress.pages")} />
                <Stat icon={Flame} value={String(streak)} label={t("mobile:m3.progress.streakDays")} />
              </div>
            </div>
            <div className="m-card m-card--pad">
              <p className="m-overline mb-3">{t("mobile:m3.progress.lastMonths")}</p>
              <Heatmap cells={grid} />
              <p className="m-caption mt-3">{t("mobile:m3.progress.monthLine", { minutes: formatMinutes(month.minutes), pages: month.pages, days: month.days })}</p>
              <p className="m-caption mt-1">{t("mobile:m3.progress.bestStreak", { count: best })}</p>
            </div>
            {remoteLoading && <div className="m-skeleton h-16 rounded-[22px]" />}
            {!auth.sessionEmail && (
              <div className="m-card m-card--pad">
                <p className="m-subtitle">{t("mobile:m3.progress.syncTitle")}</p>
                <p className="m-caption mt-1">{t("mobile:m3.progress.syncBody")}</p>
                <Button variant="tonal" small className="mt-3" onClick={() => navigate({ name: "profile" })}>{t("mobile:m3.progress.signIn")}</Button>
              </div>
            )}
          </div>
        )}

        {segment === "history" && (
          <div className="mt-4" data-testid="progress-history">
            {history.length === 0 ? (
              <EmptyState icon={Clock} title={t("mobile:m3.progress.historyEmpty")} body={t("mobile:m3.progress.historyEmptyBody")} />
            ) : history.map(([date, items]) => (
              <section key={date} className="mb-4">
                <p className="m-overline mb-2">{dayLabel(date)}</p>
                <div className="m-card">
                  {items.map((session) => (
                    <button key={session.id} type="button" className="m-list-item w-full text-left" onClick={() => setEditing(session)}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{session.bookTitle}</span>
                        <span className="m-caption m-num block">
                          {[session.pages > 0 ? t("mobile:m3.session.pagesCount", { count: session.pages }) : null, t("mobile:m3.session.minutesCount", { count: session.minutes }), session.source === "manual" ? t("mobile:m3.progress.manual") : new Intl.DateTimeFormat(getActiveLocale(), { hour: "2-digit", minute: "2-digit" }).format(new Date(session.startedAt))].filter(Boolean).join(" · ")}
                          {session.syncState === "pending" || session.syncState === "dirty" ? ` · ${t("mobile:m3.progress.waitingSync")}` : ""}
                        </span>
                      </span>
                      <Pencil size={16} className="flex-none text-foreground-subtle" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {segment === "ranking" && (
          <div className="mt-2 -mx-4">
            {auth.sessionEmail ? (
              <Suspense fallback={<div className="m-skeleton mx-4 h-64 rounded-[22px]" />}>
                <MobileLeaderboardScreen sessionEmail={auth.sessionEmail} onOpenProfile={() => navigate({ name: "profile" })} />
              </Suspense>
            ) : (
              <EmptyState icon={Trophy} title={t("mobile:m3.progress.rankingSignedOut")} body={t("mobile:m3.progress.rankingSignedOutBody")} action={<Button variant="tonal" onClick={() => navigate({ name: "profile" })}>{t("mobile:m3.progress.signIn")}</Button>} />
            )}
          </div>
        )}
      </div>
      {segment !== "ranking" && <Fab icon={Plus} label={t("mobile:m3.progress.addReading")} extended onClick={() => setAdding(true)} testId="add-reading" />}
      {editing && <SessionEditSheet session={editing} onClose={() => setEditing(null)} />}
      {adding && <ManualEntrySheet onClose={() => setAdding(false)} />}
      <BottomSheet open={goalOpen} onClose={() => setGoalOpen(false)} title={t("mobile:m3.progress.goalTitle")} closeLabel={t("mobile:m3.actions.close")}
        footer={<Button block onClick={() => { saveDailyGoal(goal); setGoalOpen(false); }}>{t("mobile:m3.actions.save")}</Button>}>
        <p className="m-caption mb-3">{t("mobile:m3.progress.goalBody")}</p>
        <Stepper value={goal} onChange={setGoal} min={5} max={240} step={5} label={t("mobile:m3.progress.goalTitle")} unit={t("mobile:m3.session.minutesUnit")} />
      </BottomSheet>
    </div>
  );
}
