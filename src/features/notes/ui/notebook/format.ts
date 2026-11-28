import type { NoteAnchor } from "../../../../core/notes";
import { translate } from "../../../../i18n";

/** "p. 12 · Chapter 3" / "34% · Section" — where a passage is, in words. */
export function anchorLabel(anchor: Pick<NoteAnchor, "page" | "position" | "chapter">): string {
  const where = anchor.page ? translate("notes:anchor.page", { page: anchor.page }) : `${Math.round(anchor.position * 100)}%`;
  return anchor.chapter ? `${where} · ${anchor.chapter}` : where;
}

export function anchorShortLabel(anchor: Pick<NoteAnchor, "page" | "position">): string {
  return anchor.page ? translate("notes:anchor.page", { page: anchor.page }) : `${Math.round(anchor.position * 100)}%`;
}

/** Relative time for lists ("5 min", "yesterday", or a date). */
export function relativeTime(iso: string, language: string): string {
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) return "";
  const seconds = Math.round((time - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(language, { numeric: "auto", style: "short" });
  const abs = Math.abs(seconds);
  if (abs < 60) return formatter.format(0, "minute");
  if (abs < 3600) return formatter.format(Math.round(seconds / 60), "minute");
  if (abs < 86_400) return formatter.format(Math.round(seconds / 3600), "hour");
  if (abs < 7 * 86_400) return formatter.format(Math.round(seconds / 86_400), "day");
  return date.toLocaleDateString(language, { day: "numeric", month: "short", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
