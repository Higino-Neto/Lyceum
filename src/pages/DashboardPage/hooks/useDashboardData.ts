import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCategories, type Category } from "../../../api/database";
import { DAILY_GOAL_STORAGE_KEY, normalizeGoals, READING_GOALS_STORAGE_KEY, STREAK_FREEZE_STORAGE_KEY, type ReadingGoals } from "../../../features/stats/goals";
import type { ReadingRecord } from "../../../features/stats/readingAnalytics";
import useGetReadings from "../../../hooks/useGetReadings";
import { useLocalStorage } from "../../../hooks/useLocalStorage";

const EMPTY: ReadingRecord[] = [];

/** The signed-in user's reading log, typed for the analytics helpers. */
export function useReadingRecords() {
  const query = useGetReadings();
  const records = useMemo<ReadingRecord[]>(() => (query.data as ReadingRecord[] | undefined) ?? EMPTY, [query.data]);
  return { records, isLoading: query.isLoading };
}

/** Local-library statistics; only available in the desktop app. */
export function useLibrarySummary() {
  const available = typeof window !== "undefined" && Boolean(window.api?.statsLibrarySummary);
  const query = useQuery({
    queryKey: ["stats", "library"],
    queryFn: () => window.api!.statsLibrarySummary(),
    enabled: available,
    staleTime: 60_000,
  });
  return { ...query, available };
}

export function useCategories() {
  return useQuery<Category[]>({ queryKey: ["categories"], queryFn: getCategories, staleTime: 5 * 60_000 });
}

export function useReadingGoals() {
  const [dailyGoal, setDailyGoal] = useLocalStorage<number>(DAILY_GOAL_STORAGE_KEY, 0);
  const [stored, setStored] = useLocalStorage<ReadingGoals>(READING_GOALS_STORAGE_KEY, normalizeGoals({}));
  const goals = useMemo(() => normalizeGoals(stored), [stored]);
  return { dailyGoal: Number(dailyGoal) || 0, setDailyGoal, goals, setGoals: setStored };
}

export function useStreakFreeze() {
  return useLocalStorage<boolean>(STREAK_FREEZE_STORAGE_KEY, false);
}

/** Data URLs for library thumbnails, keyed by thumbnail path. */
export function useThumbnails(paths: Array<string | null | undefined>) {
  const unique = useMemo(() => [...new Set(paths.filter((path): path is string => Boolean(path)))].sort(), [paths]);
  const query = useQuery({
    queryKey: ["stats", "thumbnails", unique],
    queryFn: async () => (await window.api!.getThumbnails(unique)) as Record<string, string | null>,
    enabled: unique.length > 0 && Boolean(window.api?.getThumbnails),
    staleTime: 10 * 60_000,
  });
  return query.data ?? {};
}
