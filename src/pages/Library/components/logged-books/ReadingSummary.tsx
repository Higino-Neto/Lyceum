import type { ReadingTotals } from "../../../../features/reading-log/useLoggedBooks";
import { formatDate, formatNumber, useTranslation } from "../../../../i18n";

/** What the reading log holds about a book: how far it got, then time, entries and last day. */
export default function ReadingSummary({ totals, totalPages }: { totals: ReadingTotals; totalPages: number | null }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const percent = totalPages ? Math.min(100, Math.round((totals.pages / totalPages) * 100)) : null;
  const time = totals.minutes < 60 ? `${totals.minutes} min` : `${Math.floor(totals.minutes / 60)} h ${totals.minutes % 60} min`;
  const facts = [
    totals.minutes > 0 && { label: t("library:external.timeRead"), value: time },
    totals.sessions > 0 && { label: t("library:external.entries"), value: formatNumber(totals.sessions, locale) },
    totals.last && { label: t("library:external.lastReading"), value: formatDate(new Date(`${totals.last.slice(0, 10)}T12:00:00`), locale) },
  ].filter((fact) => typeof fact === "object");

  return (
    <section aria-label={t("library:external.readings")} className="space-y-3 tabular-nums">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-xs text-foreground-subtle">{t("library:external.pagesRead")}</p>
          {percent !== null && <p className="text-xs font-medium text-primary">{percent}%</p>}
        </div>
        <p className="text-sm text-foreground">
          {formatNumber(totals.pages, locale)}
          {totalPages ? <span className="text-foreground-subtle"> / {formatNumber(totalPages, locale)}</span> : null}
        </p>
        {percent !== null && (
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
      {facts.length > 0 && (
        <dl className="grid grid-cols-3 gap-3">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="truncate text-xs text-foreground-subtle" title={fact.label}>{fact.label}</dt>
              <dd className="text-sm text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
