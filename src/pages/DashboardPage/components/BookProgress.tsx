import { motion, useReducedMotion } from "motion/react";
import { useTranslation } from "../../../i18n";

/**
 * How far a book is: what was read before this week, earlier this week and
 * today, each in a stronger tone. New pages slide in when a reading is logged.
 */
export default function BookProgress({ read, week, today, total }: { read: number; week: number; today: number; total: number }) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const done = Math.min(read, total);
  const todayPart = Math.min(today, done);
  const weekPart = Math.min(Math.max(0, week - today), done - todayPart);
  const parts = [
    { key: "before", pages: done - todayPart - weekPart, tone: "bg-primary/35" },
    { key: "week", pages: weekPart, tone: "bg-primary/65" },
    { key: "today", pages: todayPart, tone: "bg-primary" },
  ];
  const label = t("dashboard:quickReading.progress", { today, week, read, total });

  return (
    <div role="progressbar" aria-label={label} title={label} aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-border">
      {parts.map((part) => (
        <motion.span
          key={part.key}
          className={`block h-full ${part.tone}`}
          initial={false}
          animate={{ width: `${(part.pages / total) * 100}%` }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      ))}
    </div>
  );
}
