import { getActiveLocale } from "../../i18n";
import { addDays, localDate } from "../sessions/sessionModel";

/** "today", "yesterday" or a short localized date. */
export function formatDay(date: string) {
  const today = localDate(new Date());
  const yesterday = localDate(addDays(new Date(), -1));
  if (date === today) return "today";
  if (date === yesterday) return "yesterday";
  return new Intl.DateTimeFormat(getActiveLocale(), { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));
}
