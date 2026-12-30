import { useMemo, useId } from "react";
import AnimatedModal from "../../../../components/ui/AnimatedModal";
import { bookKeyOf } from "../../../../core/library/library-books";
import JoinWorkspace from "../../../../features/library/join/JoinWorkspace";
import type { JoinGroupView } from "../../../../features/library/join/joinBooks";
import { useTranslation } from "../../../../i18n";
import type { BookWithThumbnail, DocumentRecord } from "../../../../types/LibraryTypes";

export const JOIN_DIALOG = "flex h-[800px] max-h-full w-full max-w-[1240px] flex-col overflow-hidden rounded-sm border border-border bg-background shadow-2xl";

interface JoinBooksDialogProps {
  /** Files chosen to be one book; none closes it. */
  files: readonly BookWithThumbnail[];
  onClose: () => void;
  onLibraryChanged: () => void | Promise<void>;
}

/** Joins the files that were selected, showing first what the book will have. */
export default function JoinBooksDialog({ files, onClose, onLibraryChanged }: JoinBooksDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const groups = useMemo((): JoinGroupView[] => {
    const books = new Map<string, DocumentRecord[]>();
    for (const file of files) books.set(bookKeyOf(file), [...(books.get(bookKeyOf(file)) ?? []), file as DocumentRecord]);
    if (books.size < 2) return [];
    return [{ key: [...books.keys()].join("|"), sure: true, doubts: [], books: [...books].map(([key, members]) => ({ key, files: members, doubt: null })) }];
  }, [files]);
  return (
    <AnimatedModal open={groups.length > 0} ariaLabelledBy={titleId} onBackdropClick={onClose} backdropClassName="p-4" className={JOIN_DIALOG}>
      <JoinWorkspace key={groups[0]?.key} titleId={titleId} title={t("library:books.mergeBooks")} groups={groups} empty={null} onLibraryChanged={onLibraryChanged} onReload={() => undefined} onClose={onClose} />
    </AnimatedModal>
  );
}
