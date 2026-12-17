import { BookOpenText, CalendarDays, Clock, NotebookPen } from "lucide-react";
import type { ReactNode } from "react";
import type { ReadingTotals } from "../../../../features/reading-log/useLoggedBooks";
import { formatDate, useTranslation } from "../../../../i18n";

/** What the reading log holds about a book: progress, time, sessions and last reading. */
export default function ReadingSummary({ totals, totalPages }: { totals: ReadingTotals; totalPages: number | null }) {
  const { t, i18n } = useTranslation();
  const ratio = totalPages ? Math.min(1, totals.pages / totalPages) : 0;
  const fact = (icon: ReactNode, label: string, value: string) => (
    <span title={label} aria-label={`${label}: ${value}`} className="flex items-center gap-1.5 whitespace-nowrap">
      <span className="text-foreground-subtle" aria-hidden>{icon}</span>
      {value}
    </span>
  );
  return (
    <section aria-label={t("library:external.readings")} className="rounded-sm border border-border bg-background/60 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs tabular-nums text-foreground">
        {fact(<BookOpenText size={13} />, t("library:external.pagesRead"), totalPages ? `${totals.pages} / ${totalPages}` : String(totals.pages))}
        {totals.minutes > 0 && fact(<Clock size={13} />, t("library:external.timeRead"), totals.minutes < 60 ? `${totals.minutes} min` : `${Math.floor(totals.minutes / 60)} h ${totals.minutes % 60} min`)}
        {totals.sessions > 0 && fact(<NotebookPen size={13} />, t("library:external.entries"), String(totals.sessions))}
        {totals.last && fact(<CalendarDays size={13} />, t("library:external.lastReading"), formatDate(new Date(`${totals.last.slice(0, 10)}T12:00:00`), i18n.resolvedLanguage))}
      </div>
      {totalPages ? (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${ratio * 100}%` }} />
        </div>
      ) : null}
    </section>
  );
}
