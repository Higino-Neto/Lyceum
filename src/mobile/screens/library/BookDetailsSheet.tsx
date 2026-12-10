import { BookOpen, Check, CheckCheck, FolderInput, GraduationCap, Heart, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "../../../i18n";
import { useMobileApp } from "../../app/appContext";
import { canReadAsLyceum } from "../../learning/learningSupport";
import { formatFileSize } from "../../libraryModel";
import type { MobileBook, ReadingStatus } from "../../types";
import { BookCover } from "../../ui/BookCover";
import { BottomSheet } from "../../ui/BottomSheet";
import { Button, Chip, ListItem } from "../../ui/components";
import { MoveToFolderSheet } from "./MoveToFolderSheet";

/** Everything about one book, with the frequent actions first. */
export function BookDetailsSheet({ book, onClose }: { book: MobileBook; onClose: () => void }) {
  const { t } = useTranslation();
  const { openBook, updateBook, removeBooks, state } = useMobileApp();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author ?? "");
  const [category, setCategory] = useState(book.category);
  const folder = state.folders.find((item) => item.id === book.folderId);
  const statuses: ReadingStatus[] = ["want", "reading", "finished", "abandoned"];

  if (moving) return <MoveToFolderSheet open onClose={() => { setMoving(false); onClose(); }} bookIds={[book.id]} />;

  return (
    <BottomSheet open onClose={onClose} snap="half" closeLabel={t("mobile:m3.actions.close")} title={editing ? t("mobile:m3.book.editTitle") : undefined} testId="book-details"
      footer={editing
        ? <Button block icon={Check} onClick={() => { updateBook(book.id, { title: title.trim() || book.title, author: author.trim() || undefined, category: category.trim() || book.category }); setEditing(false); }}>{t("mobile:m3.actions.save")}</Button>
        : <Button block icon={BookOpen} onClick={() => { onClose(); openBook(book.id, "reader"); }}>{t("mobile:m3.book.read")}</Button>}>
      {editing ? (
        <div className="grid gap-4 pt-2">
          <label className="mobile-control-group"><span className="mobile-control-label">{t("mobile:m3.book.titleField")}</span><input className="mobile-field" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label className="mobile-control-group"><span className="mobile-control-label">{t("mobile:m3.book.authorField")}</span><input className="mobile-field" value={author} onChange={(event) => setAuthor(event.target.value)} /></label>
          <label className="mobile-control-group"><span className="mobile-control-label">{t("mobile:m3.book.categoryField")}</span><input className="mobile-field" list="m3-categories" value={category} onChange={(event) => setCategory(event.target.value)} /><datalist id="m3-categories">{state.categories.map((item) => <option key={item} value={item} />)}</datalist></label>
        </div>
      ) : (
        <>
          <div className="flex gap-4">
            <BookCover book={book} className="w-[96px] flex-none" eager />
            <div className="min-w-0 flex-1">
              <h2 className="m-title line-clamp-3">{book.title}</h2>
              {book.author && <p className="m-caption mt-1">{book.author}</p>}
              <p className="m-caption m-num mt-2">{[book.fileType.toUpperCase(), book.fileSize ? formatFileSize(book.fileSize) : null, book.fileType === "pdf" && book.totalPages > 1 ? t("mobile:m3.book.pages", { count: book.totalPages }) : null].filter(Boolean).join(" · ")}</p>
              {folder && <p className="m-caption mt-1 truncate">{t("mobile:m3.book.inFolder", { name: folder.name })}</p>}
              {book.missing && <p className="mt-2 text-[13px] text-destructive">{t("mobile:m3.book.missing")}</p>}
            </div>
          </div>
          <p className="m-overline mb-2 mt-5">{t("mobile:m3.book.status")}</p>
          <div className="flex flex-wrap gap-2">
            {statuses.map((status) => <Chip key={status} selected={(book.readingStatus ?? "want") === status} onClick={() => updateBook(book.id, { readingStatus: status })}>{t(`mobile:m3.book.statuses.${status}`)}</Chip>)}
          </div>
          <div className="m-list mt-5">
            {canReadAsLyceum(book) && <ListItem icon={GraduationCap} title={t("mobile:m3.book.readLearning")} subtitle={book.textQuality === "low" ? t("mobile:m3.book.scannedHint") : t("mobile:m3.book.readLearningHint")} onClick={() => { onClose(); openBook(book.id, "learning"); }} />}
            <ListItem icon={Heart} title={book.isFavorite ? t("mobile:m3.book.unfavorite") : t("mobile:m3.book.favorite")} onClick={() => updateBook(book.id, { isFavorite: !book.isFavorite })} />
            <ListItem icon={CheckCheck} title={t("mobile:m3.book.markFinished")} onClick={() => updateBook(book.id, { readingStatus: "finished", progressPercent: 100 })} />
            <ListItem icon={Pencil} title={t("mobile:m3.book.edit")} onClick={() => setEditing(true)} />
            <ListItem icon={FolderInput} title={t("mobile:m3.library.move")} onClick={() => setMoving(true)} />
            <ListItem icon={Trash2} title={t("mobile:m3.actions.delete")} subtitle={book.sourceUri && !book.storagePath ? t("mobile:m3.book.deleteKeepsFile") : undefined} onClick={async () => { await removeBooks([book.id]); onClose(); }} />
          </div>
        </>
      )}
    </BottomSheet>
  );
}
