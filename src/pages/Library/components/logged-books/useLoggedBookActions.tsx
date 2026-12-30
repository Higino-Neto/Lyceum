import { useCallback, useMemo, useState, type ReactNode } from "react";
import { GitMerge, MoveRight, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { updateBook } from "../../../../api/database";
import { deleteLoggedBook } from "../../../../features/reading-log/deleteLoggedBook";
import LibraryPickerDialog from "../../../../components/library/LibraryPickerDialog";
import { matchesLibraryBookSearch } from "../../../../components/library/libraryPickerFilters";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import { coverFromFile } from "../../../../features/reading-log/coverImage";
import type { ExternalBook } from "../../../../features/reading-log/externalBooks";
import { linkExternalBook } from "../../../../features/reading-log/linkExternalBook";
import { useLoggedBooks } from "../../../../features/reading-log/useLoggedBooks";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import { useTranslation } from "../../../../i18n";
import type { BookWithThumbnail, DocumentRecord } from "../../../../types/LibraryTypes";
import { getTitleWithoutExtension } from "../../utils";

export type LoggedEntry = ExternalBook<DocumentRecord>;

/** The search that finds something for this title: the title itself, or its longest word that does. */
function searchFor(title: string, files: BookWithThumbnail[]): string {
  const finds = (query: string) => files.some((file) => matchesLibraryBookSearch(file, query));
  if (finds(title)) return title;
  const words = title.split(/\s+/).filter((word) => word.length > 3).sort((a, b) => b.length - a.length);
  return words.find(finds) ?? title;
}

/** The reading log's books for the library page, what can be done with them, and the dialogs that takes. */
export function useLoggedBookActions({ enabled, onMerged, onDeleted }: { enabled: boolean; onMerged: (file: DocumentRecord) => void; onDeleted: () => void }) {
  const { t } = useTranslation();
  const logged = useLoggedBooks(enabled);
  const { books, files, external, refresh } = logged;
  // Shared with the duplicate finder: a suggestion turned down there stays away here too.
  const [dismissedKeys, setDismissedKeys] = useLocalStorage<string[]>("library_duplicateDismissed", []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [picking, setPicking] = useState<LoggedEntry | null>(null);
  const [deleting, setDeleting] = useState<LoggedEntry | null>(null);
  const [merging, setMerging] = useState<{ entry: LoggedEntry; file: DocumentRecord } | null>(null);

  const suggestions = useMemo(
    () => external.filter(({ book, match }) => match && !dismissedKeys.includes(`log:${book.id}`)),
    [dismissedKeys, external],
  );
  const run = useCallback(async (id: string, work: () => Promise<void>): Promise<boolean> => {
    setBusyId(id);
    try {
      await work();
      await refresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("library:external.saveFailed"));
      return false;
    } finally {
      setBusyId(null);
    }
  }, [refresh, t]);

  const merge = async () => {
    if (!merging) return;
    const { entry, file } = merging;
    if (!await run(entry.book.id, () => linkExternalBook(entry.book, file, books))) return;
    setMerging(null);
    toast.success(t("library:external.linked"));
    onMerged(file);
  };

  const remove = async () => {
    if (!deleting || !await run(deleting.book.id, () => deleteLoggedBook(deleting.book.id))) return;
    setDeleting(null);
    toast.success(t("library:external.deleted"));
    onDeleted();
  };

  const pickable = files as unknown as BookWithThumbnail[];
  const initialSearch = useMemo(() => (picking ? searchFor(picking.book.title, pickable) : ""), [pickable, picking]);
  const dialogs: ReactNode = enabled ? (
    <>
      <LibraryPickerDialog
        open={picking !== null}
        books={pickable}
        title={t("library:external.pickTitle", { title: picking?.book.title ?? "" })}
        initialSearch={initialSearch}
        onClose={() => setPicking(null)}
        onSelect={(picked) => {
          const file = files.find((item) => item.fileHash === picked.fileHash);
          if (picking && file) setMerging({ entry: picking, file });
          setPicking(null);
        }}
      />
      <Dialog
        open={merging !== null}
        onClose={busyId ? undefined : () => setMerging(null)}
        title={t("library:external.mergeTitle")}
        icon={<GitMerge size={16} className="text-foreground-subtle" />}
        widthClassName="max-w-lg"
        footer={(
          <DialogActions
            cancelLabel={t("common:actions.cancel")}
            confirmLabel={t("library:external.merge")}
            onCancel={() => setMerging(null)}
            onConfirm={() => void merge()}
            confirmDisabled={busyId !== null}
            cancelDisabled={busyId !== null}
          />
        )}
      >
        {merging && (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-sm text-foreground">
              <div className="min-w-0">
                <p className="text-xs text-foreground-subtle">{t("library:external.readings")}</p>
                <p className="mt-0.5 line-clamp-3 break-words">{merging.entry.book.title}</p>
              </div>
              <MoveRight size={16} className="text-foreground-subtle" aria-hidden />
              <div className="min-w-0">
                <p className="text-xs text-foreground-subtle">{t("library:external.inside")}</p>
                <p className="mt-0.5 line-clamp-3 break-words font-medium">{getTitleWithoutExtension(merging.file.title, merging.file.fileType)}</p>
              </div>
            </div>
            <p className="text-xs text-foreground-muted">
              {t("library:external.mergeBody", { count: logged.totals.get(merging.entry.book.id)?.pages ?? 0 })}
            </p>
          </>
        )}
      </Dialog>
      <Dialog
        open={deleting !== null}
        onClose={busyId ? undefined : () => setDeleting(null)}
        title={t("library:external.deleteTitle", { title: deleting?.book.title ?? "" })}
        icon={<Trash2 size={16} className="shrink-0 text-destructive" />}
        footer={(
          <DialogActions
            tone="danger"
            cancelLabel={t("common:actions.cancel")}
            confirmLabel={t("common:actions.delete")}
            onCancel={() => setDeleting(null)}
            onConfirm={() => void remove()}
            confirmDisabled={busyId !== null}
            cancelDisabled={busyId !== null}
          />
        )}
      >
        <p className="text-sm text-foreground-muted">{t("library:external.deleteBody", { count: logged.totals.get(deleting?.book.id ?? "")?.sessions ?? 0 })}</p>
      </Dialog>
    </>
  ) : null;

  return {
    ...logged,
    suggestions,
    busyId,
    dialogs,
    pick: setPicking,
    askMerge: (entry: LoggedEntry, file: DocumentRecord) => setMerging({ entry, file }),
    askDelete: setDeleting,
    dismiss: (entry: LoggedEntry) => setDismissedKeys((current) => [...current, `log:${entry.book.id}`]),
    setCover: (entry: LoggedEntry, image: File) => run(entry.book.id, async () => updateBook(entry.book.id, { thumbnail_url: await coverFromFile(image) })),
    update: (entry: LoggedEntry, changes: { title?: string; author?: string | null; isbn?: string | null; total_pages?: number | null }) => run(entry.book.id, () => updateBook(entry.book.id, changes)),
  };
}

export type LoggedBookActions = ReturnType<typeof useLoggedBookActions>;
