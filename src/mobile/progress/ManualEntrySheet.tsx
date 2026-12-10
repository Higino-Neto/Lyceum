import { useMemo, useState } from "react";
import { useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { addManualSession } from "../sessions/sessionService";
import { addDays, localDate } from "../sessions/sessionModel";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, Chip, Stepper } from "../ui/components";
import { haptic } from "../ui/haptics";

/**
 * Optional manual entry (paper books, reading elsewhere). Suggests the books
 * being read, remembers each book's category, and needs no typing.
 */
export function ManualEntrySheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { state } = useMobileApp();
  const suggestions = useMemo(() => state.books
    .filter((book) => book.lastOpenedAt)
    .sort((a, b) => String(b.lastOpenedAt).localeCompare(String(a.lastOpenedAt)))
    .slice(0, 6), [state.books]);
  const [bookId, setBookId] = useState<string | undefined>(suggestions[0]?.id);
  const [title, setTitle] = useState(suggestions[0]?.title ?? "");
  const [pages, setPages] = useState(10);
  const [minutes, setMinutes] = useState(20);
  const [date, setDate] = useState(localDate(new Date()));
  const today = localDate(new Date());
  const yesterday = localDate(addDays(new Date(), -1));
  const book = state.books.find((item) => item.id === bookId);

  const save = async () => {
    const name = title.trim();
    if (!name) return;
    await addManualSession({ bookId, title: name, pages, minutes, date, category: book?.category });
    haptic("success");
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} snap="full" title={t("mobile:m3.progress.addReading")} closeLabel={t("mobile:m3.actions.close")} testId="manual-entry"
      footer={<Button block disabled={!title.trim()} onClick={save}>{t("mobile:m3.actions.save")}</Button>}>
      <p className="m-overline mb-2 mt-1">{t("mobile:m3.session.book")}</p>
      {suggestions.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {suggestions.map((item) => <Chip key={item.id} selected={bookId === item.id} onClick={() => { setBookId(item.id); setTitle(item.title); }}>{item.title.length > 28 ? `${item.title.slice(0, 27)}…` : item.title}</Chip>)}
        </div>
      )}
      <input className="mobile-field w-full" value={title} onChange={(event) => { setTitle(event.target.value); setBookId(undefined); }} placeholder={t("mobile:m3.session.otherBook")} aria-label={t("mobile:m3.session.book")} />
      <p className="m-overline mb-2 mt-5">{t("mobile:m3.session.pages")}</p>
      <Stepper value={pages} onChange={setPages} min={1} max={2000} label={t("mobile:m3.session.pages")} unit={t("mobile:m3.session.pagesUnit")} />
      <p className="m-overline mb-2 mt-5">{t("mobile:m3.session.minutes")}</p>
      <Stepper value={minutes} onChange={setMinutes} min={1} max={1440} step={5} label={t("mobile:m3.session.minutes")} unit={t("mobile:m3.session.minutesUnit")} />
      <p className="m-overline mb-2 mt-5">{t("mobile:m3.session.day")}</p>
      <div className="flex flex-wrap gap-2">
        <Chip selected={date === today} onClick={() => setDate(today)}>{t("mobile:m3.dates.today")}</Chip>
        <Chip selected={date === yesterday} onClick={() => setDate(yesterday)}>{t("mobile:m3.dates.yesterday")}</Chip>
        <label className="m-chip" aria-pressed={date !== today && date !== yesterday}>
          <input type="date" className="w-[8.5rem] bg-transparent outline-none" max={today} value={date} onChange={(event) => event.target.value && setDate(event.target.value)} aria-label={t("mobile:m3.session.otherDay")} />
        </label>
      </div>
      {book?.category && <p className="m-caption mt-4">{t("mobile:m3.session.category", { name: book.category })}</p>}
    </BottomSheet>
  );
}
