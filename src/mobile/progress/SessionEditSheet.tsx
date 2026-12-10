import { Trash2 } from "lucide-react";
import { useState } from "react";
import { getActiveLocale, useTranslation } from "../../i18n";
import { deleteSession, editSession } from "../sessions/sessionService";
import { addDays, localDate, type ReadingSession } from "../sessions/sessionModel";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, Chip, Stepper } from "../ui/components";
import { haptic } from "../ui/haptics";

export function formatDay(date: string) {
  const today = localDate(new Date());
  const yesterday = localDate(addDays(new Date(), -1));
  if (date === today) return "today";
  if (date === yesterday) return "yesterday";
  return new Intl.DateTimeFormat(getActiveLocale(), { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));
}

/** Edit pages, minutes and day of a session (steppers, no typing needed). */
export function SessionEditSheet({ session, onClose, onDeleted }: { session: ReadingSession; onClose: () => void; onDeleted?: () => void }) {
  const { t } = useTranslation();
  const [pages, setPages] = useState(session.pages);
  const [minutes, setMinutes] = useState(session.minutes);
  const [date, setDate] = useState(session.readingDate);
  const today = localDate(new Date());
  const yesterday = localDate(addDays(new Date(), -1));
  const save = async () => {
    await editSession(session.id, { pages, minutes, readingDate: date });
    haptic("success");
    onClose();
  };
  return (
    <BottomSheet open onClose={onClose} title={session.bookTitle} closeLabel={t("mobile:m3.actions.close")} testId="session-edit"
      footer={<div className="flex gap-2"><Button variant="danger" icon={Trash2} onClick={async () => { await deleteSession(session.id); onDeleted?.(); onClose(); }}>{t("mobile:m3.actions.delete")}</Button><Button block onClick={save}>{t("mobile:m3.actions.save")}</Button></div>}>
      <p className="m-overline mt-2">{t("mobile:m3.session.pages")}</p>
      <Stepper value={pages} onChange={setPages} min={0} max={2000} label={t("mobile:m3.session.pages")} unit={t("mobile:m3.session.pagesUnit")} />
      <p className="m-overline mt-4">{t("mobile:m3.session.minutes")}</p>
      <Stepper value={minutes} onChange={setMinutes} min={1} max={1440} step={5} label={t("mobile:m3.session.minutes")} unit={t("mobile:m3.session.minutesUnit")} />
      <p className="m-overline mt-4 mb-2">{t("mobile:m3.session.day")}</p>
      <div className="flex flex-wrap gap-2">
        <Chip selected={date === today} onClick={() => setDate(today)}>{t("mobile:m3.dates.today")}</Chip>
        <Chip selected={date === yesterday} onClick={() => setDate(yesterday)}>{t("mobile:m3.dates.yesterday")}</Chip>
        <label className="m-chip" aria-pressed={date !== today && date !== yesterday}>
          <input type="date" className="w-[8.5rem] bg-transparent outline-none" max={today} value={date} onChange={(event) => event.target.value && setDate(event.target.value)} aria-label={t("mobile:m3.session.otherDay")} />
        </label>
      </div>
    </BottomSheet>
  );
}
