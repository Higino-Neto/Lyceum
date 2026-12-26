import { type Dispatch, FormEvent, ReactNode, type SetStateAction, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Circle, Flame, Save, Target } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import EmptyPrompt from "../../../components/ui/EmptyPrompt";
import { useSelectedUsers } from "../../../contexts/SelectedUsersContext";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import getReadings from "../../../utils/getReadings";
import getUserReadings from "../../../utils/getUserReadings";
import {
  getWeekdayInitials,
  i18next,
  useTranslation,
} from "../../../i18n";

const ICON_SIZE = 16;
const STROKE_WIDTH = 1.5;

interface StreakReading {
  reading_date: string;
  pages: number;
}

interface DayStreak {
  date: string;
  dayName: string;
  dayNumber: number;
  hasRead: boolean;
  pagesRead: number;
  goalRatio: number;
  goalComplete: boolean;
}

interface StreakPerson {
  userId: string;
  username: string;
  isCurrentUser: boolean;
  readings: StreakReading[];
}

function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getTodayIso(): string {
  return toLocalIsoDate(new Date());
}

function sumPagesByDate(readings: StreakReading[]): Map<string, number> {
  const pagesByDate = new Map<string, number>();

  readings.forEach((reading) => {
    pagesByDate.set(
      reading.reading_date,
      (pagesByDate.get(reading.reading_date) ?? 0) + reading.pages,
    );
  });

  return pagesByDate;
}

function getWeekDays(
  readings: StreakReading[],
  dailyGoal: number,
  weekdayLabels: readonly string[],
): DayStreak[] {
  const today = new Date();
  const dayOfWeek = today.getDay();
  const daysToSubtract = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const startOfWeek = new Date(today.getTime());
  startOfWeek.setDate(startOfWeek.getDate() - daysToSubtract);
  startOfWeek.setHours(0, 0, 0, 0);

  const pagesByDate = sumPagesByDate(readings);

  return Array.from({ length: 7 }, (_, index) => {
    const currentDate = new Date(startOfWeek);
    currentDate.setDate(startOfWeek.getDate() + index);
    const date = toLocalIsoDate(currentDate);
    const pagesRead = pagesByDate.get(date) ?? 0;
    const goalRatio =
      dailyGoal > 0 ? Math.min(1, pagesRead / dailyGoal) : pagesRead > 0 ? 1 : 0;

    return {
      date,
      dayName: weekdayLabels[currentDate.getDay()] ?? "",
      dayNumber: currentDate.getDate(),
      hasRead: pagesRead > 0,
      pagesRead,
      goalRatio,
      goalComplete: dailyGoal > 0 ? pagesRead >= dailyGoal : pagesRead > 0,
    };
  });
}

function computeCurrentStreak(
  readings: StreakReading[],
  dailyGoal: number,
): number {
  if (!readings || readings.length === 0) return 0;

  const pagesByDate = sumPagesByDate(readings);
  let streak = 0;
  const today = new Date();

  for (let index = 0; index < 365; index++) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    const pagesRead = pagesByDate.get(toLocalIsoDate(date)) ?? 0;
    const countsForStreak =
      dailyGoal > 0 ? pagesRead >= dailyGoal : pagesRead > 0;

    if (!countsForStreak) break;
    streak++;
  }

  return streak;
}

function getWeeklyPages(
  readings: StreakReading[],
  weekdayLabels: readonly string[],
): number {
  return getWeekDays(readings, 0, weekdayLabels).reduce(
    (sum, day) => sum + day.pagesRead,
    0,
  );
}


/** Pages read in a day, short enough for the day circle (1.2k past 999). */
function compactPages(pages: number): string {
  return pages >= 1000 ? `${(pages / 1000).toFixed(pages >= 10_000 ? 0 : 1)}k` : String(pages);
}

function DayIcon({
  day,
  dailyGoal,
  isToday,
  isFuture,
  isWinningDay,
  reduceMotion,
}: {
  day: DayStreak;
  dailyGoal: number;
  isToday: boolean;
  isFuture: boolean;
  isWinningDay: boolean;
  reduceMotion: boolean;
}) {
  // The best day is told by its fill and check mark; no extra halo.
  const winRing = isWinningDay ? "shadow-sm" : "";

  if (isFuture) {
    return (
      <div className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-dashed border-border-strong">
        <Circle size={8} className="text-foreground" strokeWidth={1} />
      </div>
    );
  }

  if (dailyGoal > 0) {
    return (
      <div
        className={`relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 ${
          isToday ? "border-primary" : "border-border-strong"
        } bg-surface-muted ${winRing}`}
      >
        <motion.div
          className="absolute inset-x-0 bottom-0 bg-primary"
          initial={reduceMotion ? false : { height: 0 }}
          animate={{ height: `${day.goalRatio * 100}%` }}
          transition={{ duration: reduceMotion ? 0 : 0.55, ease: "easeOut" }}
        />
        {day.hasRead && (
          <span className={`relative text-[11px] font-semibold tabular-nums ${day.goalRatio >= 0.55 ? "text-primary-foreground" : "text-foreground"}`}>
            {compactPages(day.pagesRead)}
          </span>
        )}
      </div>
    );
  }

  if (day.hasRead) {
    return (
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-full ${
          isToday ? "bg-primary" : "bg-primary"
        } ${winRing}`}
      >
        <span className="text-[11px] font-semibold tabular-nums text-primary-foreground">{compactPages(day.pagesRead)}</span>
      </div>
    );
  }

  return (
    <div
      className={`flex h-9 w-9 items-center justify-center rounded-full border-2 ${
        isToday
          ? "border-border-strong bg-foreground-subtle/10"
          : "border-border-strong bg-surface-muted"
      } ${winRing}`}
    >
      {isToday ? (
        <span className="text-[10px] font-bold text-foreground-muted">!</span>
      ) : (
        <Circle size={6} className="text-foreground-subtle" strokeWidth={STROKE_WIDTH} />
      )}
    </div>
  );
}

function GoalControls({
  dailyGoal,
  setDailyGoal,
  isOpen,
  setIsOpen,
}: {
  isOpen: boolean;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
  dailyGoal: number;
  setDailyGoal: (goal: number) => void;
}) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const [goalDraft, setGoalDraft] = useState(dailyGoal > 0 ? String(dailyGoal) : "");

  useEffect(() => {
    if (isOpen) {
      setGoalDraft(dailyGoal > 0 ? String(dailyGoal) : "");
    }
  }, [dailyGoal, isOpen]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextGoal = Math.max(0, Math.floor(Number(goalDraft) || 0));
    setDailyGoal(nextGoal);
    setIsOpen(false);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border transition ${
          dailyGoal > 0
            ? "border-primary bg-primary-muted text-primary"
            : "border-border-strong bg-surface-muted text-foreground-muted hover:text-foreground"
        }`}
        aria-label={t("dashboard:streak.goalLabel")}
        title={
          dailyGoal > 0
            ? t("dashboard:streak.goalValue", { count: dailyGoal })
            : t("dashboard:streak.goalLabel")
        }
      >
        <Target size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.form
            onSubmit={handleSubmit}
            className="absolute right-0 top-10 z-20 flex items-center gap-2 rounded-sm border border-border-strong bg-background p-2 shadow-xl"
            initial={reduceMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: reduceMotion ? 0 : 0.14 }}
          >
            <input
              type="number"
              autoFocus
              min="0"
              inputMode="numeric"
              value={goalDraft}
              onChange={(event) => setGoalDraft(event.target.value)}
              placeholder={t("common:units.pageShort", { count: 0 }).replace("0", "")}
              aria-label={t("dashboard:streak.pagesPerDay")}
              className="h-8 w-20 rounded-sm border border-border-strong bg-surface px-2 text-sm text-foreground placeholder:text-input-placeholder focus:border-primary"
            />
            <button
              type="submit"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm bg-primary text-primary-foreground transition hover:bg-primary-hover"
              aria-label={t("dashboard:streak.saveGoal")}
            >
              <Save size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
            </button>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}

function WeeklyStreakPanel({
  person,
  dailyGoal,
  todayStr,
  index,
  comparisonDelta: _comparisonDelta,
  comparisonActive: _comparisonActive,
  winningDates,
  goalControls,
}: {
  person: StreakPerson;
  dailyGoal: number;
  todayStr: string;
  index: number;
  comparisonDelta: number;
  comparisonActive: boolean;
  winningDates: Set<string>;
  goalControls?: ReactNode;
}) {
  const { t } = useTranslation();
  const weekdayLabels = getWeekdayInitials(i18next.language);
  const reduceMotion = useReducedMotion();
  const [pulse, setPulse] = useState(false);
  const [floatText, setFloatText] = useState<{
    pages: number;
    metaBatida: boolean;
  } | null>(null);

  useEffect(() => {
    if (!person.isCurrentUser) return;
    const handler = (event: Event) => {
      setPulse(true);
      setTimeout(() => setPulse(false), 500);

      const detail = (event as CustomEvent).detail;
      if (detail?.pages) {
        setFloatText({ pages: detail.pages, metaBatida: detail.metaBatida ?? false });
        setTimeout(() => setFloatText(null), 3500);
      }
    };
    window.addEventListener("lyceum:reading-submitted", handler);
    return () => window.removeEventListener("lyceum:reading-submitted", handler);
  }, [person.isCurrentUser]);

  const weekDays = useMemo(
    () => getWeekDays(person.readings, dailyGoal, weekdayLabels),
    [dailyGoal, person.readings, weekdayLabels],
  );
  const currentDayIndex = weekDays.findIndex((day) => day.date === todayStr);
  const currentStreak = computeCurrentStreak(person.readings, dailyGoal);
  const todayPages = weekDays[currentDayIndex]?.pagesRead ?? 0;
  const todayComplete = weekDays[currentDayIndex]?.goalComplete ?? false;

  return (
    <section className={index === 0 ? "space-y-12" : "space-y-3 border-t border-border pt-3"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Flame size={ICON_SIZE} className="text-foreground-subtle" strokeWidth={STROKE_WIDTH} />
          <span
            className={`truncate text-sm font-semibold ${
              person.isCurrentUser ? "text-foreground" : "text-foreground-muted"
            }`}
          >
            {person.username}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* {comparisonActive && (
            <span className={`text-xs font-semibold ${deltaClass}`}>{deltaText}</span>
          )} */}
          {goalControls}
        </div>
      </div>

      <div className="relative">
        <div className="flex items-center justify-between gap-1 pt-1">
          {weekDays.map((day, dayIndex) => {
            const isToday = dayIndex === currentDayIndex;
            const isFuture = day.date > todayStr;

            return (
              <motion.div
                key={day.date}
                className="flex flex-1 flex-col h-full items-center gap-1.5"
                initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduceMotion ? 0 : dayIndex * 0.03, duration: 0.18 }}
              >
                <div className="group relative">
                  <div>
                    <DayIcon
                      day={day}
                      dailyGoal={dailyGoal}
                      isToday={isToday}
                      isFuture={isFuture}
                      isWinningDay={winningDates.has(day.date)}
                      reduceMotion={Boolean(reduceMotion)}
                    />
                  </div>
                  {day.hasRead && (
                    <div className="pointer-events-none absolute -top-8 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-border-strong px-2 py-0.5 text-[10px] font-medium text-foreground opacity-0 transition-opacity group-hover:opacity-100">
                      {t("dashboard:streak.pages", { count: day.pagesRead })}
                    </div>
                  )}
                </div>
                <span
                  className={`text-[11px] font-medium ${
                    isFuture
                      ? "text-foreground-subtle"
                      : day.goalComplete
                        ? "text-primary"
                        : isToday
                          ? "text-primary"
                          : "text-foreground-subtle"
                  }`}
                >
                  {day.dayName}
                </span>
              </motion.div>
            );
          })}
        </div>

        {floatText && currentDayIndex >= 0 && (
          <motion.div
            key={floatText.pages}
            initial={{ opacity: 1, y: 0 }}
            animate={{ opacity: 0, y: -120 }}
            transition={{
              duration: reduceMotion ? 0 : 3,
              ease: "easeOut",
            }}
            className="pointer-events-none absolute z-10 whitespace-nowrap text-sm font-bold"
            style={{
              left: `${((currentDayIndex + 0.5) / 7) * 100}%`,
              top: "-0.25rem",
              transform: "translateX(-50%)",
            }}
          >
            {floatText.metaBatida ? (
              <span className="text-warning">
                {t("dashboard:streak.goalHit")}
              </span>
            ) : (
              <span className="text-primary">+{floatText.pages}p</span>
            )}
          </motion.div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          <motion.div
            animate={pulse ? { scale: [1, 1.4, 1] } : { scale: 1 }}
            transition={{ duration: 0.5 }}
          >
            <Flame className="text-foreground-muted" size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
          </motion.div>
          <span className="text-sm font-bold text-foreground-muted">
            {t("dashboard:streak.days", { count: currentStreak })}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Circle
            size={ICON_SIZE}
            className={todayComplete ? "text-primary" : "text-foreground-muted"}
            strokeWidth={STROKE_WIDTH}
            fill={todayComplete ? "currentColor" : "none"}
          />
          <span
            className={`text-sm font-bold ${
              todayComplete ? "text-primary" : "text-foreground-muted"
            }`}
          >
            {dailyGoal > 0
              ? `${todayPages}/${dailyGoal}p`
              : todayPages > 0
                ? t("dashboard:streak.pages", { count: todayPages })
                : "-"}
          </span>
        </div>
      </div>
    </section>
  );
}

function getWinningDatesByUser(
  people: StreakPerson[],
  weekdayLabels: readonly string[],
): Map<string, Set<string>> {
  const weeklyPagesByUser = people.map((person) => ({
    userId: person.userId,
    pagesByDate: new Map(
      getWeekDays(person.readings, 0, weekdayLabels).map((day) => [
        day.date,
        day.pagesRead,
      ]),
    ),
  }));
  const winners = new Map<string, Set<string>>();

  weeklyPagesByUser.forEach(({ userId }) => {
    winners.set(userId, new Set());
  });

  if (weeklyPagesByUser.length < 2) {
    return winners;
  }

  const dates = new Set<string>();
  weeklyPagesByUser.forEach(({ pagesByDate }) => {
    pagesByDate.forEach((_pages, date) => dates.add(date));
  });

  dates.forEach((date) => {
    const scores = weeklyPagesByUser.map(({ userId, pagesByDate }) => ({
      userId,
      pages: pagesByDate.get(date) ?? 0,
    }));
    const maxPages = Math.max(...scores.map((score) => score.pages));
    if (maxPages <= 0) return;

    const dayWinners = scores.filter((score) => score.pages === maxPages);
    if (dayWinners.length !== 1) return;

    winners.get(dayWinners[0].userId)?.add(date);
  });

  return winners;
}

export function WeeklyStreak() {
  const { t } = useTranslation();
  const weekdayLabels = getWeekdayInitials(i18next.language);
  const reduceMotion = useReducedMotion();
  const { selectedUsers } = useSelectedUsers();
  const [dailyGoal, setDailyGoal] = useLocalStorage<number>(
    "daily_reading_goal_pages",
    0,
  );
  const [goalOpen, setGoalOpen] = useState(false);
  const { data: readings, isLoading } = useQuery({
    queryKey: ["readings"],
    queryFn: getReadings,
  });

  const selectedUserIds = selectedUsers.map((user) => user.user_id).join(",");
  const { data: selectedPeople, isLoading: isLoadingSelected } = useQuery<
    StreakPerson[]
  >({
    queryKey: ["weeklyStreakSelectedReadings", selectedUserIds],
    queryFn: async () => {
      const results = await Promise.all(
        selectedUsers.map(async (user) => ({
          userId: user.user_id,
          username: user.username,
          isCurrentUser: false,
          readings: await getUserReadings(user.user_id),
        })),
      );
      return results;
    },
    enabled: selectedUsers.length > 0,
    staleTime: 0,
  });

  const people = useMemo<StreakPerson[]>(() => {
    return [
      {
        userId: "current-user",
        username: t("dashboard:streak.you"),
        isCurrentUser: true,
        readings: readings ?? [],
      },
      ...(selectedPeople ?? []),
    ];
  }, [readings, selectedPeople, t]);

  const todayStr = getTodayIso();
  const weeklyTotals = people.map((person) =>
    getWeeklyPages(person.readings, weekdayLabels),
  );
  const currentWeeklyPages = weeklyTotals[0] ?? 0;
  const bestFriendWeeklyPages = Math.max(0, ...weeklyTotals.slice(1));
  const comparisonActive = people.length > 1;
  const winningDatesByUser = useMemo(
    () => getWinningDatesByUser(people, weekdayLabels),
    [people, weekdayLabels],
  );

  if (isLoading || isLoadingSelected) {
    return (
      <div className="h-full rounded-sm border border-border bg-surface p-5">
        <div className="mb-5 h-5 w-28 animate-pulse rounded bg-surface-muted" />
        <div className="mb-5 flex justify-between gap-2">
          {[...Array(7)].map((_, index) => (
            <div key={index} className="flex flex-1 flex-col items-center gap-2">
              <div className="h-9 w-9 animate-pulse rounded-full bg-surface-muted" />
              <div className="h-3 w-5 animate-pulse rounded bg-surface-muted" />
            </div>
          ))}
        </div>
        <div className="mb-4 h-px bg-surface-muted" />
        <div className="flex justify-between">
          <div className="h-8 w-24 animate-pulse rounded bg-surface-muted" />
          <div className="h-8 w-24 animate-pulse rounded bg-surface-muted" />
        </div>
      </div>
    );
  }

  const isNew = (readings ?? []).length === 0 && !comparisonActive && dailyGoal <= 0;

  return (
    <motion.div
      className="flex h-full flex-col gap-3 rounded-sm border border-border bg-surface p-4"
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0 : 0.16 }}
    >
      {isNew && (
        <div className="relative flex flex-1 flex-col">
          <div className="absolute right-0 top-0">
            <GoalControls dailyGoal={dailyGoal} setDailyGoal={setDailyGoal} isOpen={goalOpen} setIsOpen={setGoalOpen} />
          </div>
          <EmptyPrompt
            className="flex-1"
            icon={<Flame size={18} />}
            title={t("dashboard:empty.streakTitle")}
            description={t("dashboard:empty.streakText")}
            action={{ label: t("dashboard:empty.streakAction"), icon: <Target size={14} />, onClick: () => setGoalOpen(true) }}
          />
        </div>
      )}
      {!isNew && people.map((person, index) => {
        const comparisonDelta = person.isCurrentUser
          ? currentWeeklyPages - bestFriendWeeklyPages
          : weeklyTotals[index] - currentWeeklyPages;

        return (
          <WeeklyStreakPanel
            key={person.userId}
            person={person}
            dailyGoal={dailyGoal}
            todayStr={todayStr}
            index={index}
            comparisonDelta={comparisonDelta}
            comparisonActive={comparisonActive}
            winningDates={winningDatesByUser.get(person.userId) ?? new Set()}
            goalControls={
              index === 0 ? (
                <GoalControls dailyGoal={dailyGoal} setDailyGoal={setDailyGoal} isOpen={goalOpen} setIsOpen={setGoalOpen} />
              ) : undefined
            }
          />
        );
      })}
    </motion.div>
  );
}

export default WeeklyStreak;
