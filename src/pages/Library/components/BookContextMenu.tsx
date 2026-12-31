import {
  BookOpen, CircleDot, ClipboardCopy, Copy, FolderInput, FolderOpen, GitMerge, Image, Languages, Mail, NotebookPen,
  PanelRight, Pencil, RefreshCw, Send, Shuffle, SquareArrowOutUpRight, Star, Trash2, Unlink,
} from "lucide-react";
import { isLearningSourceFormat } from "../../../core/language-learning/learningFormats";
import ContextMenu, { type ContextMenuEntry } from "../../../components/ui/ContextMenu";
import { isAccountBook } from "../../../features/devices/account/model";
import { isEditableBook } from "../../../features/kindle/deviceSending";
import type { MoreMenuAction } from "../../../components/ui/MoreMenu";
import { isReaderSupported } from "../../../features/library/model/readerFormats";
import { useTranslation } from "../../../i18n";
import { bookKeyOf } from "../../../core/library/library-books";
import { getEffectiveReadingStatus, isMergedGroup, LIBRARY_STATUS_SELECT_OPTIONS } from "../../../lib/readingStatus";
import DeviceIcon from "../../../features/devices/DeviceIcon";
import type { LibraryDevice } from "../../../types/DeviceTypes";
import type { BookWithThumbnail, ReadingStatus } from "../../../types/LibraryTypes";
import { getFileTypeLabel, getTitleWithoutExtension } from "../utils";
import { getBookFiles } from "./BookGrid/bookFiles";

/** What the right button was pressed on. */
export interface BookMenuTarget {
  x: number;
  y: number;
  book: BookWithThumbnail;
  /** Every file the menu acts on. */
  files: BookWithThumbnail[];
}

export interface BookMenuActions {
  open: (file: BookWithThumbnail) => void;
  openNotes: (file: BookWithThumbnail) => void;
  openLearning: (file: BookWithThumbnail) => void;
  showDetails: () => void;
  /** Copies or moves books of a device into the library. */
  bring: (files: BookWithThumbnail[], folder: string | null) => void;
  /** Brings files of watched folders into the library. */
  addToLibrary: (files: BookWithThumbnail[], action: "move" | "copy") => void;
  setStatus: (files: BookWithThumbnail[], status: ReadingStatus) => void;
  setRating: (files: BookWithThumbnail[], rating: number) => void;
  editMetadata: (files: BookWithThumbnail[]) => void;
  coverActions: (file: BookWithThumbnail) => MoreMenuAction[];
  restoreCovers: (files: BookWithThumbnail[]) => void;
  convert: (files: BookWithThumbnail[]) => void;
  sendToKindle: (files: BookWithThumbnail[]) => void;
  sendToDevice: (files: BookWithThumbnail[], device: LibraryDevice) => void;
  move: (files: BookWithThumbnail[], folder: string | null) => void;
  moveToNewFolder: (files: BookWithThumbnail[]) => void;
  copyFiles: (files: BookWithThumbnail[]) => void;
  showInFolder: (file: BookWithThumbnail) => void;
  merge: (files: BookWithThumbnail[]) => void;
  separate: (files: BookWithThumbnail[]) => void;
  remove: (files: BookWithThumbnail[]) => void;
}

interface BookContextMenuProps {
  target: BookMenuTarget;
  /** Folders of the library, by their path in it. */
  folders: string[];
  /** Books of a USB device cannot be changed. */
  readOnly: boolean;
  /** Their device is not plugged in: there is nothing to do with them now. */
  away?: boolean;
  devices?: LibraryDevice[];
  busy: boolean;
  actions: BookMenuActions;
  onClose: () => void;
}

const SIZE = 14;
const same = <T,>(values: T[]): T | undefined => (values.every((value) => value === values[0]) ? values[0] : undefined);

/** Menu of the right button on a book, or on all the selected ones. */
export default function BookContextMenu({ target, folders, readOnly, away = false, devices = [], busy, actions, onClose }: BookContextMenuProps) {
  const { t } = useTranslation();
  const { book, files } = target;
  // A merged book is one book with many files.
  const books = new Set(files.map((file) => bookKeyOf(file))).size;
  const one = books === 1;
  const main = files.find((file) => file.fileHash === book.fileHash) ?? files[0]!;
  const readable = files.filter((file) => file.fileType === "lyceum" || isReaderSupported(file.filePath, file.fileType));
  const first = readable.includes(main) ? main : readable[0];
  const learning = files.find((file) => isLearningSourceFormat(String(file.fileType)));
  const status = same(files.map(getEffectiveReadingStatus));
  const rating = same(files.map((file) => Math.round((file.rating || 0) / 2)));
  const merged = files.some(isMergedGroup);
  const formats = one ? getBookFiles(book).filter((file) => readable.includes(file)) : [];
  const canEdit = !readOnly || files.every((file) => isEditableBook(file.fileHash));
  /** On another device of the account: only what brings them can be done. */
  const remote = files.some((file) => isAccountBook(file.fileHash));
  const outside = readOnly ? [] : files.filter((file) => file.isSynced !== 1);

  const entries: (ContextMenuEntry | false)[] = [
    one && { id: "open", label: t("library:menu.open"), icon: <BookOpen size={SIZE} />, disabled: !first, onSelect: () => actions.open(first!) },
    one && !readOnly && {
      id: "open-as", label: t("library:menu.openAs"), icon: <SquareArrowOutUpRight size={SIZE} />, disabled: !first,
      items: [
        ...(formats.length > 1 ? [...formats.map((file) => ({
          id: file.fileHash, label: `${getFileTypeLabel(file.fileType, file.filePath)}${formats.filter((other) => other.fileType === file.fileType).length > 1 ? ` · ${file.fileName ?? ""}` : ""}`,
          icon: <BookOpen size={SIZE} />, onSelect: () => actions.open(file),
        })), "separator" as const] : []),
        { id: "notes", label: t("library:menu.withNotes"), icon: <NotebookPen size={SIZE} />, onSelect: () => actions.openNotes(first!) },
        ...(learning ? [{ id: "learning", label: t("library:menu.learning"), icon: <Languages size={SIZE} />, onSelect: () => actions.openLearning(learning) }] : []),
      ],
    },
    { id: "details", label: t("library:details.show"), icon: <PanelRight size={SIZE} />, keys: "Alt+P", onSelect: actions.showDetails },
    "separator",
    !readOnly && {
      id: "status", label: t("library:list.columns.status"), icon: <CircleDot size={SIZE} />, disabled: busy,
      items: LIBRARY_STATUS_SELECT_OPTIONS.map((option) => ({ id: option.value, label: t(option.labelKey), checked: status === option.value, onSelect: () => actions.setStatus(files, option.value) })),
    },
    !readOnly && {
      id: "rating", label: t("library:list.columns.rating"), icon: <Star size={SIZE} />, disabled: busy,
      items: [5, 4, 3, 2, 1, 0].map((stars) => ({
        id: String(stars), label: stars === 0 ? t("library:menu.noRating") : t("library:menu.stars", { count: stars }),
        icon: stars === 0 ? undefined : <span className="flex w-[70px] text-primary">{Array.from({ length: stars }, (_, index) => <Star key={index} size={12} className="fill-current" />)}</span>,
        checked: rating === stars, onSelect: () => actions.setRating(files, stars * 2),
      })),
    },
    canEdit && { id: "metadata", label: t("library:metadata.title"), icon: <Pencil size={SIZE} />, keys: "F2", disabled: busy, onSelect: () => actions.editMetadata(files) },
    canEdit && (files.length === 1
      ? { id: "cover", label: t("library:detail.cover"), icon: <Image size={SIZE} />, items: actions.coverActions(main).map(({ id, title, icon, onClick }) => ({ id, label: title, icon, onSelect: onClick })) }
      : { id: "covers", label: t("library:menu.restoreCovers"), icon: <RefreshCw size={SIZE} />, disabled: busy, onSelect: () => actions.restoreCovers(files) }),
    "separator",
    !remote && { id: "convert", label: t("library:menu.convert"), icon: <Shuffle size={SIZE} />, onSelect: () => actions.convert(files) },
    !readOnly && {
      id: "send", label: t("library:menu.sendTo"), icon: <Send size={SIZE} />,
      items: [
        ...devices.map((device) => ({
          id: device.id, label: device.name, icon: <DeviceIcon kind={device.kind} size={SIZE} />,
          disabled: busy || device.sendId === null, hint: device.sendId === null ? t("library:devices.plugToSend") : device.connected ? undefined : t("library:devices.queue.whenOpened"),
          onSelect: () => actions.sendToDevice(files, device),
        })),
        ...(devices.length > 0 ? ["separator" as const] : []),
        { id: "options", label: t("library:devices.sendOptions"), icon: <Mail size={SIZE} />, onSelect: () => actions.sendToKindle(files) },
      ],
    },
    "separator",
    !readOnly && {
      id: "move", label: t("library:menu.moveTo"), icon: <FolderInput size={SIZE} />, disabled: busy,
      items: [
        { id: "new", label: t("library:menu.newFolder"), onSelect: () => actions.moveToNewFolder(files) },
        "separator",
        { id: "root", label: t("library:folders.root"), onSelect: () => actions.move(files, null) },
        ...folders.map((folder) => ({ id: `folder:${folder}`, label: folder.replace(/[\\/]+/g, " / "), onSelect: () => actions.move(files, folder) })),
      ],
    },
    readOnly && {
      id: "bring", label: t("library:transfer.bringTo"), icon: <FolderInput size={SIZE} />, disabled: busy,
      items: [
        { id: "root", label: t("library:folders.root"), onSelect: () => actions.bring(files, null) },
        ...folders.map((folder) => ({ id: `folder:${folder}`, label: folder.replace(/[\\/]+/g, " / "), onSelect: () => actions.bring(files, folder) })),
      ],
    },
    outside.length > 0 && { id: "to-library", label: t("library:list.moveToLibrary"), icon: <FolderInput size={SIZE} />, disabled: busy, onSelect: () => actions.addToLibrary(outside, "move") },
    outside.length > 0 && { id: "copy-to-library", label: t("library:list.copyToLibrary"), icon: <Copy size={SIZE} />, disabled: busy, onSelect: () => actions.addToLibrary(outside, "copy") },
    one && !remote && { id: "folder", label: t("library:menu.showInFolder"), icon: <FolderOpen size={SIZE} />, onSelect: () => actions.showInFolder(main) },
    !remote && { id: "copy", label: t("library:menu.copyFiles", { count: files.length }), icon: <ClipboardCopy size={SIZE} />, keys: "Ctrl+C", onSelect: () => actions.copyFiles(files) },
    !readOnly && !one && { id: "merge", label: t("library:page.merge"), icon: <GitMerge size={SIZE} />, disabled: busy, onSelect: () => actions.merge(files) },
    !readOnly && merged && { id: "separate", label: t("library:menu.separate"), icon: <Unlink size={SIZE} />, disabled: busy, onSelect: () => actions.separate(files) },
    "separator",
    !readOnly && { id: "remove", label: t("library:menu.remove"), icon: <Trash2 size={SIZE} />, keys: "Del", danger: true, disabled: busy, onSelect: () => actions.remove(files) },
  ];
  const shown = entries.filter((entry): entry is ContextMenuEntry => entry !== false && (!away || (entry !== "separator" && entry.id === "details")))
    .filter((entry, index, list) => entry !== "separator" || (index > 0 && index < list.length - 1 && list[index - 1] !== "separator"));

  return (
    <ContextMenu
      key={`${target.x}:${target.y}:${book.fileHash}`}
      x={target.x}
      y={target.y}
      label={t("library:menu.label")}
      title={one ? getTitleWithoutExtension(book.title, book.fileType) : t("library:menu.books", { count: books })}
      entries={shown}
      onClose={onClose}
    />
  );
}
