import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useSessions } from "../sessions/sessionService";
import { mergeRecords, totalsByDay } from "../sessions/sessionModel";

const GOAL_KEY = "lyceum-mobile-daily-goal-minutes";

export function readDailyGoal() {
  const value = Number(localStorage.getItem(GOAL_KEY));
  return Number.isFinite(value) && value >= 5 ? value : 20;
}

export function saveDailyGoal(minutes: number) {
  localStorage.setItem(GOAL_KEY, String(Math.max(5, Math.round(minutes))));
}

/**
 * Everything read: this phone's sessions plus, when signed in, the account's
 * reading log (other devices, manual entries from the desktop). Synced
 * sessions are counted once.
 */
export function useReadingRecords(sessionEmail: string | null) {
  const sessions = useSessions();
  const remote = useQuery({
    queryKey: ["m3-readings", sessionEmail],
    enabled: Boolean(sessionEmail),
    staleTime: 5 * 60_000,
    queryFn: async () => (await import("../../api/database")).getUserReadings(),
  });
  return useMemo(() => {
    const records = mergeRecords(sessions, remote.data ?? []);
    return { sessions, records, days: totalsByDay(records), remoteLoading: remote.isLoading && Boolean(sessionEmail), remoteError: remote.error, refetch: remote.refetch };
  }, [remote.data, remote.error, remote.isLoading, remote.refetch, sessionEmail, sessions]);
}
