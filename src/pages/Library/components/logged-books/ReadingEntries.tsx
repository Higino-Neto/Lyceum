import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { deleteReadingEntry, getBookReadings, type BookReading } from "../../../../api/database";
import EditReadingDialog from "../../../../components/EditReadingDialog";
import { formatDate, formatNumber, useTranslation } from "../../../../i18n";
import { formatMinutes } from "./formatMinutes";

const FIRST = 8;
const ACTION = "flex h-7 w-7 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle hover:bg-border-strong hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";

/** The entries of the reading log about one book, which may have several logs, the last ones first, to be corrected or taken out. */
export default function ReadingEntries({ logIds }: { logIds: readonly string[] }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const queryClient = useQueryClient();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<BookReading | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const { data: entries = [] } = useQuery({
    queryKey: ["readings", "book", logIds],
    queryFn: async () => (await Promise.all(logIds.map(getBookReadings))).flat().sort((a, b) => b.reading_date.localeCompare(a.reading_date)),
  });
  if (entries.length === 0) return null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["readings"] });
  const remove = async (id: string) => {
    setRemoving(id);
    try {
      await deleteReadingEntry(id);
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("library:external.saveFailed"));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <section>
      <h3 className="mb-1 text-xs text-foreground-subtle">{t("library:external.entries")}</h3>
      <ul className="divide-y divide-border">
        {(all ? entries : entries.slice(0, FIRST)).map((entry) => (
          <li key={entry.id} className="group flex h-9 items-center gap-3 text-xs tabular-nums">
            <span className="min-w-0 flex-1 truncate text-foreground-muted">{formatDate(new Date(`${entry.reading_date.slice(0, 10)}T12:00:00`), locale)}</span>
            {entry.reading_time > 0 && <span className="text-foreground-subtle group-focus-within:hidden group-hover:hidden">{formatMinutes(entry.reading_time)}</span>}
            <span className="hidden gap-0.5 group-focus-within:flex group-hover:flex">
              <button type="button" onClick={() => setEditing(entry)} title={t("library:external.editEntry")} aria-label={t("library:external.editEntry")} className={ACTION}><Pencil size={13} /></button>
              <button type="button" disabled={removing !== null} onClick={() => void remove(entry.id)} title={t("library:external.deleteEntry")} aria-label={t("library:external.deleteEntry")} className={ACTION}><Trash2 size={13} /></button>
            </span>
            <span className="min-w-14 text-right text-foreground">{t("library:units.pagesAbbrev", { count: Number(entry.pages) })}</span>
          </li>
        ))}
      </ul>
      {entries.length > FIRST && (
        <button type="button" aria-expanded={all} onClick={() => setAll((value) => !value)} className="mt-1 cursor-pointer text-xs font-medium text-primary hover:underline">
          {all ? t("library:details.showLess") : `${t("library:details.showMore")} (${formatNumber(entries.length - FIRST, locale)})`}
        </button>
      )}
      <EditReadingDialog
        isOpen={editing !== null}
        reading={editing && { ...editing, reading_date: editing.reading_date.slice(0, 10), category_id: editing.category_id ?? undefined }}
        onClose={() => setEditing(null)}
        onSuccess={() => void refresh()}
      />
    </section>
  );
}
