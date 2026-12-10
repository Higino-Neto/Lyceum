import { Check, Flame, Pencil, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../i18n";
import { deleteSession, useSessions } from "../sessions/sessionService";
import { currentStreak, totalsByDay, visibleSessions, type ReadingSession } from "../sessions/sessionModel";
import { SessionEditSheet } from "../progress/SessionEditSheet";
import { useLayer } from "../navigation/layers";
import { haptic } from "../ui/haptics";

/**
 * Shown after closing a book: the session is already saved. "Undo" removes
 * it, "Edit" opens the steppers. Hides itself after a few seconds.
 */
export function SessionSummarySheet({ session, onClose }: { session: ReadingSession; onClose: () => void }) {
  const { t } = useTranslation();
  const sessions = useSessions();
  const [editing, setEditing] = useState(false);
  const live = sessions.find((item) => item.id === session.id) ?? session;
  const streak = useMemo(() => currentStreak(totalsByDay(visibleSessions(sessions).map((item) => ({ date: item.readingDate, pages: item.pages, minutes: item.minutes, title: item.bookTitle })))), [sessions]);
  useLayer(!editing, onClose);

  useEffect(() => {
    haptic("success");
    if (editing) return undefined;
    const timer = window.setTimeout(onClose, 9000);
    return () => window.clearTimeout(timer);
  }, [editing, onClose]);

  if (editing) return <SessionEditSheet session={live} onClose={onClose} onDeleted={onClose} />;

  const parts = [
    live.pages > 0 ? t("mobile:m3.session.pagesCount", { count: live.pages }) : null,
    t("mobile:m3.session.minutesCount", { count: live.minutes }),
  ].filter(Boolean).join(" · ");

  return (
    <div className="m-snackbar !items-stretch !bg-surface !p-0 !text-foreground border border-border" data-immersive="false" role="status" data-testid="session-summary" style={{ bottom: "calc(var(--m-tabbar) + 12px + env(safe-area-inset-bottom))" }}>
      <div className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-primary-muted text-primary"><Check size={20} /></span>
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">{parts}</p>
          <p className="flex items-center gap-1 truncate text-[13px] text-foreground-muted">
            {streak > 0 && <><Flame size={13} className="text-warning" aria-hidden="true" />{t("mobile:m3.session.streak", { count: streak })} · </>}
            {t("mobile:m3.session.saved")}
          </p>
        </div>
      </div>
      <div className="flex flex-none items-center pr-1">
        <button type="button" className="m-btn m-btn--ghost m-btn--sm" onClick={async () => { await deleteSession(session.id); haptic("light"); onClose(); }} data-testid="session-undo"><Undo2 size={16} aria-hidden="true" />{t("mobile:m3.actions.undo")}</button>
        <button type="button" className="m-btn m-btn--ghost m-btn--sm" onClick={() => setEditing(true)} data-testid="session-edit-button"><Pencil size={15} aria-hidden="true" />{t("mobile:m3.actions.edit")}</button>
      </div>
    </div>
  );
}
