import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, EyeOff, Link2, LoaderCircle } from "lucide-react";
import toast from "react-hot-toast";
import AnimatedModal from "../../../components/ui/AnimatedModal";
import { InfoHint, Tip } from "../../../components/ui/Tip";
import { useBetaFeature } from "../../../features/feature-flags/betaFeatures";
import JoinWorkspace from "../../../features/library/join/JoinWorkspace";
import type { JoinGroupView } from "../../../features/library/join/joinBooks";
import { distinctKey, findDuplicateGroups } from "../../../features/library/model/duplicates";
import { linkExternalBook } from "../../../features/reading-log/linkExternalBook";
import { useLoggedBooks } from "../../../features/reading-log/useLoggedBooks";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTranslation } from "../../../i18n";
import type { DocumentRecord } from "../../../types/LibraryTypes";
import { JOIN_DIALOG } from "./dialogs/JoinBooksDialog";

interface DuplicateFinderDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after books are joined or removed, so the library can refresh. */
  onLibraryChanged: () => void | Promise<void>;
}

const LOGGED = "log:";
const ROW_BUTTON = "cursor-pointer rounded-sm p-2 text-foreground-muted hover:bg-surface-muted hover:text-foreground";

export default function DuplicateFinderDialog({ open, onClose, onLibraryChanged }: DuplicateFinderDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  /** `turn` changes with each search, and the screen starts over with it. */
  const [found, setFound] = useState<{ turn: number; groups: JoinGroupView[]; dismissed: JoinGroupView[] } | null>(null);
  const [hidden, setHidden] = useLocalStorage<string[]>("library_duplicateDismissed", []);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const searches = useRef(0);

  const search = useCallback(async () => {
    const turn = searches.current += 1;
    setFound(null);
    try {
      // Groups hidden before 1.37 were kept in the window.
      const old = hiddenRef.current.filter((key) => !key.startsWith(LOGGED));
      if (old.length > 0) {
        await window.api.setDistinctFiles(old.map((key) => key.split("|")));
        setHidden(hiddenRef.current.filter((key) => key.startsWith(LOGGED)));
      }
      const [files, pairs] = await Promise.all([window.api.getDocuments() as Promise<DocumentRecord[]>, window.api.getDistinctFiles()]);
      if (turn !== searches.current) return;
      const distinct = new Set(pairs.map(([a, b]) => distinctKey(a, b)));
      setFound({ turn, groups: findDuplicateGroups(files, { distinct }), dismissed: distinct.size > 0 ? findDuplicateGroups(files, { distinct, dismissed: true }) : [] });
    } catch (error) {
      console.error(error);
      if (turn !== searches.current) return;
      setFound({ turn, groups: [], dismissed: [] });
      toast.error(t("library:duplicates.failed"));
    }
  }, [setHidden, t]);
  const latest = useRef(search);
  latest.current = search;
  useEffect(() => {
    if (open) void latest.current();
  }, [open]);

  const loggedEnabled = useBetaFeature("loggedBooks");
  const { external, totals, refresh } = useLoggedBooks(open && loggedEnabled);
  const logged = useMemo(
    () => (loggedEnabled ? external : []).filter(({ book, match }) => match && !hidden.includes(LOGGED + book.id)),
    [external, hidden, loggedEnabled],
  );
  const link = async ({ book, match }: (typeof logged)[number]) => {
    try {
      await linkExternalBook(book, match!);
      await refresh();
      toast.success(t("library:external.linked"));
    } catch {
      toast.error(t("library:external.saveFailed"));
    }
  };

  return (
    <AnimatedModal open={open} ariaLabelledBy={titleId} onBackdropClick={onClose} backdropClassName="p-4" className={JOIN_DIALOG}>
      {found ? (
        <JoinWorkspace
          key={found.turn}
          titleId={titleId}
          title={t("library:duplicates.title")}
          groups={found.groups}
          dismissed={found.dismissed}
          onLibraryChanged={onLibraryChanged}
          onReload={search}
          onClose={onClose}
          empty={(
            <p className="flex items-center gap-2 text-sm text-foreground-muted">
              <Check size={18} className="text-primary" aria-hidden />{t("library:duplicates.empty")}<InfoHint text={t("library:duplicates.emptyHint")} />
            </p>
          )}
        >
          {logged.length > 0 && (
            <section>
              <h3 className="flex h-9 items-center gap-2 px-2 text-sm font-medium text-foreground">
                {t("library:duplicates.logged")}<span className="text-xs tabular-nums text-foreground-subtle">{logged.length}</span>
              </h3>
              {logged.map((entry) => (
                <div key={entry.book.id} className="flex items-center gap-1 rounded-sm px-2 py-1">
                  <span className="min-w-0 flex-1" title={entry.match!.title}>
                    <span className="block truncate text-sm text-foreground">{entry.book.title}</span>
                    <span className="block truncate text-xs text-foreground-subtle">{t("library:external.logged", { count: totals.get(entry.book.id)?.pages ?? 0 })} → {entry.match!.title}</span>
                  </span>
                  <Tip content={t("library:external.sameBook")}>
                    <button type="button" aria-label={t("library:external.sameBook")} onClick={() => void link(entry)} className={ROW_BUTTON}><Link2 size={14} /></button>
                  </Tip>
                  <Tip content={t("library:duplicates.notSame")}>
                    <button type="button" aria-label={t("library:duplicates.notSame")} onClick={() => setHidden((current) => [...current, LOGGED + entry.book.id])} className={ROW_BUTTON}><EyeOff size={14} /></button>
                  </Tip>
                </div>
              ))}
            </section>
          )}
        </JoinWorkspace>
      ) : (
        <div className="flex flex-1 items-center justify-center gap-3 text-sm text-foreground-subtle">
          <h2 id={titleId} className="sr-only">{t("library:duplicates.title")}</h2>
          <LoaderCircle size={18} className="animate-spin" aria-hidden />{t("library:duplicates.scanning")}
        </div>
      )}
    </AnimatedModal>
  );
}
