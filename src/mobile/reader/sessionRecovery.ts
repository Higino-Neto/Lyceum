import { recordSession } from "../sessions/sessionService";
import { isMeaningfulSession, type TrackerSnapshot } from "../sessions/sessionTracker";

export const OPEN_SESSION_KEY = "lyceum-mobile-open-session";

/** Records a session left open when Android killed the app in the background. */
export async function recoverOpenSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(OPEN_SESSION_KEY) || "null") as { snapshot: TrackerSnapshot; book: { id: string; title: string; category?: string } } | null;
    localStorage.removeItem(OPEN_SESSION_KEY);
    if (saved && isMeaningfulSession(saved.snapshot)) await recordSession(saved.snapshot, saved.book);
  } catch {
    /* nothing to recover */
  }
}
