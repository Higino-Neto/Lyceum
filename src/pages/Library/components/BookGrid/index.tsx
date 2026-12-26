import { GRID_DENSITY, TILE_DENSITY, type GridDensity, type LibraryViewMode } from "./gridDensity";
import { BookOpen, RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type DragEvent as ReactDragEvent,
  type ReactNode,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  BookWithThumbnail,
  FolderInfo,
} from "../../../../types/LibraryTypes";
import {
  getFolderBookInfo,
  useBooksInFolder,
} from "../../../../hooks/useBooksInFolder";
import {
  folderPathsEqual,
  getFolderBookCount,
  getTitleWithoutExtension,
} from "../../utils";
import FolderCard from "../FolderCard";
import FolderContextMenu from "../FolderContextMenu";
import type { SelectionModifiers } from "./selectionModifiers";
import DropActionMenu from "../DropActionMenu";
import BookCard from "./BookCard";
import BookTile from "./BookTile";
import BookListItem from "./BookListItem";
import { listRowHeight } from "./bookListLayout";
import BookListHeader from "./BookListHeader";
import FolderListItem from "./FolderListItem";
import { getBookFiles, getSelectedFilesKey } from "./bookFiles";
import { booksInBox, indexAfterKey } from "./gridGeometry";
import { useSelectionBox, type Box } from "./useSelectionBox";
import { useStableScroll } from "./useStableScroll";
import { isEditableTarget, isInsideOverlay } from "../../../../utils/fileClipboardShortcuts";
import { normalizeText } from "../../../../features/library/model/search";
import { markPerf } from "../../../../lib/perfMarks";
import { thumbnailCache } from "./thumbnailCache";
import { useTranslation } from "../../../../i18n";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import type { LibrarySortOption } from "../../../../types/LibraryTypes";
import {
  columnWidth,
  normalizeListColumnsState,
  visibleListColumns,
  DEFAULT_LIST_COLUMNS_STATE,
  type ListColumnId,
  type ListColumnsState,
} from "../../../../features/library/model/listColumns";

export type { GridDensity, LibraryViewMode } from "./gridDensity";

interface BookGridProps {
  books: BookWithThumbnail[];
  viewMode: LibraryViewMode;
  gridDensity?: GridDensity;
  /** Active sort, so list-view headers can show and toggle it. */
  sort?: LibrarySortOption;
  onSortChange?: (sort: LibrarySortOption) => void;
  onOpen: (filePath: string, fileHash?: string) => void;
  selectedHashes?: Set<string>;
  /** Files waiting to be pasted elsewhere. */
  cutHashes?: Set<string>;
  /** The book the keyboard is on; its frame is not always drawn. */
  focus?: { hash: string; framed: boolean } | null;
  onSelect?: (book: BookWithThumbnail, modifiers?: Partial<SelectionModifiers>) => void;
  /** Moves the frame and leaves the selection as it is. */
  onFocusBook?: (book: BookWithThumbnail) => void;
  /** Selects a single file of a merged book. */
  onSelectFile?: (book: BookWithThumbnail, file: BookWithThumbnail, modifiers?: Partial<SelectionModifiers>) => void;
  /** Books inside the box being drawn; `add` keeps what was selected before. */
  onSelectBox?: (books: BookWithThumbnail[], started: boolean, add: boolean) => void;
  onClearSelection?: () => void;
  onContextSelect?: (book: BookWithThumbnail, modifiers?: SelectionModifiers) => void;
  /** Right button on an empty spot. */
  onEmptyContext?: (x: number, y: number) => void;
  /** Ctrl and the wheel. */
  onDensityStep?: (step: 1 | -1) => void;
  onDragStart?: (fileHash: string) => void;
  onDragMove?: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  topContent?: ReactNode;
  /** Shown after the last book, inside the scroll area; can show more books, as these are. */
  bottomContent?: (showBooks: (books: BookWithThumbnail[]) => ReactNode) => ReactNode;
  /** Replaces the "no books" message. */
  emptyContent?: ReactNode;
  folders?: FolderInfo[];
  onFolderSelect?: (folderPath: string | null) => void;
  selectedFolder?: string | null;
  draggingBookHashes?: string[];
  onCreateFolder?: (parentPath: string | null) => void;
  onImportBook?: (targetFolder: string | null) => void;
  onRenameFolder?: (folder: FolderInfo) => void;
  onDeleteFolder?: (folder: FolderInfo) => void;
  isFolderReadOnly?: (folder: FolderInfo) => boolean;
  onMoveBook?: (
    fileHash: string,
    targetFolder: string | null,
  ) => Promise<boolean>;
  onMoveBooks?: (
    fileHashes: string[],
    targetFolder: string | null,
  ) => Promise<boolean>;
  onDropBooksOnBook?: (
    targetBook: BookWithThumbnail,
    sourceFileHashes: string[],
  ) => void | Promise<void>;
}

interface FolderContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  folder: FolderInfo | null;
}

const WIDTH_THRESHOLD = 5;
const EMPTY_FOLDERS: FolderInfo[] = [];
const NO_HASHES = new Set<string>();
/** Letters typed within this time are one word to look for. */
const TYPING_MS = 900;

function isAbsoluteFolderPath(folderPath: string) {
  return /^[a-zA-Z]:[\\/]/.test(folderPath) || folderPath.startsWith("/") || folderPath.startsWith("\\\\");
}

/** Below this width the table collapses to the title column only. */
const COMPACT_LIST_WIDTH = 560;
/** Room for the columns menu. */
const MENU_COLUMN_WIDTH = 40;

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    if (typeof ResizeObserver === "undefined") {
      const updateWidth = () => setWidth(element.getBoundingClientRect().width);
      updateWidth();
      window.addEventListener("resize", updateWidth);
      return () => window.removeEventListener("resize", updateWidth);
    }

    const observer = new ResizeObserver(([entry]) => {
      setWidth((prev) => {
        const next = entry.contentRect.width;
        return Math.abs(next - prev) > WIDTH_THRESHOLD ? next : prev;
      });
    });

    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);

    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}

const LIST_CLASS = "relative min-h-0 flex-1 outline-none [--focus-ring:transparent]";

export default function BookGrid({
  books,
  viewMode,
  gridDensity = "comfortable",
  sort,
  onSortChange,
  onOpen,
  selectedHashes = NO_HASHES,
  cutHashes = NO_HASHES,
  focus = null,
  onSelect,
  onFocusBook,
  onSelectFile,
  onSelectBox,
  onClearSelection,
  onContextSelect,
  onEmptyContext,
  onDensityStep,
  onDragStart,
  onDragMove,
  onDragEnd,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  topContent,
  bottomContent: renderBottom,
  emptyContent,
  folders = EMPTY_FOLDERS,
  onFolderSelect,
  selectedFolder = null,
  draggingBookHashes = [],
  onCreateFolder,
  onImportBook,
  onRenameFolder,
  onDeleteFolder,
  isFolderReadOnly,
  onMoveBook,
  onMoveBooks,
  onDropBooksOnBook,
}: BookGridProps) {
  const { t } = useTranslation();
  const [storedListColumns, setStoredListColumns] = useLocalStorage<ListColumnsState>(
    "library_listColumns",
    DEFAULT_LIST_COLUMNS_STATE,
  );
  const [resizePreview, setResizePreview] = useState<{ id: ListColumnId; width: number } | null>(null);
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<FolderContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    folder: null,
  });
  const [dropMenu, setDropMenu] = useState<{
    x: number;
    y: number;
    targetBook: BookWithThumbnail;
    sourceFileHashes: string[];
  } | null>(null);
  const [virtualizerOffset, setVirtualizerOffset] = useState(0);
  const staticContentRef = useRef<HTMLDivElement | null>(null);
  const [scrollRef, scrollWidth] = useElementWidth<HTMLDivElement>();
  const density = (viewMode === "tiles" ? TILE_DENSITY : GRID_DENSITY)[gridDensity];
  const listColumnsState = useMemo(
    () => normalizeListColumnsState(storedListColumns),
    [storedListColumns],
  );
  const listColumns = useMemo(() => visibleListColumns(listColumnsState), [listColumnsState]);
  const compactList = scrollWidth > 0 && scrollWidth < COMPACT_LIST_WIDTH;
  const { listGridTemplate, listMinWidth } = useMemo(() => {
    if (compactList) {
      return { listGridTemplate: `minmax(0, 1fr) ${MENU_COLUMN_WIDTH}px`, listMinWidth: 0 };
    }
    const widthOf = (id: ListColumnId) => (
      resizePreview?.id === id
        ? resizePreview.width
        : columnWidth(listColumnsState, listColumns.find((column) => column.id === id)!)
    );
    // A column of text gives room back before the table has to scroll, unless its width was chosen.
    const leastOf = (column: (typeof listColumns)[number]) => (
      column.align === "end" || column.id in listColumnsState.widths || resizePreview?.id === column.id
        ? widthOf(column.id)
        : column.minWidth
    );
    const tracks = listColumns.map((column) => (
      // Spare room goes to the columns of text, so none is left at the end.
      column.align === "end" ? `${widthOf(column.id)}px` : `minmax(${leastOf(column)}px, ${widthOf(column.id)}fr)`
    ));
    const total = listColumns.reduce((sum, column) => sum + leastOf(column), 0) + MENU_COLUMN_WIDTH;
    return {
      listGridTemplate: `${tracks.join(" ")} ${MENU_COLUMN_WIDTH}px`,
      listMinWidth: total,
    };
  }, [compactList, listColumns, listColumnsState, resizePreview]);
  const handleResizePreview = useCallback((id: ListColumnId, width: number | null) => {
    setResizePreview(width === null ? null : { id, width });
  }, []);
  const hasBooks = books.length > 0;
  const hasFolders = folders.length > 0;
  const draggingBooks = draggingBookHashes.length > 0;
  const folderBookIndex = useBooksInFolder(books, folders);
  const { gridColumns, gridRowHeight, rowCount } = useMemo(() => {
    const cols = Math.max(
      1,
      Math.floor((scrollWidth + density.gap) / (density.minWidth + density.gap)),
    );
    const colWidth = cols > 0
      ? (scrollWidth - density.gap * (cols - 1)) / cols
      : density.minWidth;
    const rowH = viewMode === "tiles" ? density.rowHeight : Math.ceil(Math.max(
      density.rowHeight,
      (colWidth - 8) * 1.5 + 88 + density.gap,
    ));
    return {
      gridColumns: cols,
      gridColumnWidth: colWidth,
      gridRowHeight: rowH,
      rowCount: viewMode !== "list" ? Math.ceil(books.length / cols) : books.length,
    };
  }, [scrollWidth, density, viewMode, books.length]);

  const rowHeight = viewMode !== "list" ? gridRowHeight : listRowHeight(gridDensity, compactList);
  const rowsHeight = rowCount * rowHeight;
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
    scrollMargin: virtualizerOffset,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const lastVirtualRow = virtualRows[virtualRows.length - 1];
  const virtualThumbnailPaths = useMemo(() => {
    const paths: string[] = [];

    for (const virtualRow of virtualRows) {
      if (viewMode !== "list") {
        const start = virtualRow.index * gridColumns;
        const end = Math.min(start + gridColumns, books.length);

        for (let index = start; index < end; index++) {
          const thumbnailPath = books[index]?.thumbnailPath;
          if (thumbnailPath) paths.push(thumbnailPath);
        }
        continue;
      }

      const thumbnailPath = books[virtualRow.index]?.thumbnailPath;
      if (thumbnailPath) paths.push(thumbnailPath);
    }

    return paths;
  }, [books, gridColumns, viewMode, virtualRows]);

  const virtualThumbnailRequests = useMemo(() => {
    const requests = new Map<string, { fileHash: string; filePath: string; fileType?: BookWithThumbnail["fileType"] | null }>();

    const collect = (book: BookWithThumbnail | undefined) => {
      if (!book || book.thumbnail || book.thumbnailPath || !book.fileHash || !book.filePath) return;
      requests.set(book.fileHash, {
        fileHash: book.fileHash,
        filePath: book.filePath,
        fileType: book.fileType,
      });
    };

    for (const virtualRow of virtualRows) {
      if (viewMode !== "list") {
        const start = virtualRow.index * gridColumns;
        const end = Math.min(start + gridColumns, books.length);
        for (let index = start; index < end; index++) {
          collect(books[index]);
        }
        continue;
      }

      collect(books[virtualRow.index]);
    }

    return Array.from(requests.values());
  }, [books, gridColumns, viewMode, virtualRows]);

  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  const lastVirtualIndex = lastVirtualRow?.index;
  useEffect(() => {
    if (
      lastVirtualIndex !== undefined &&
      lastVirtualIndex >= rowCount - 5 &&
      hasMore &&
      !loadingMore &&
      onLoadMoreRef.current
    ) {
      onLoadMoreRef.current();
    }
  }, [lastVirtualIndex, rowCount, hasMore, loadingMore]);

  useLayoutEffect(() => {
    virtualizer.measure();
  }, [rowHeight, gridColumns, viewMode, virtualizer, virtualizerOffset]);
  const columns = viewMode === "list" ? 1 : gridColumns;
  const focusIndex = focus ? books.findIndex((book) => book.fileHash === focus.hash) : -1;
  useStableScroll({ scrollRef, layout: { columns, rowHeight, offset: virtualizerOffset }, keepIndex: focusIndex });

  useEffect(() => {
    thumbnailCache.prefetch(virtualThumbnailPaths);
  }, [virtualThumbnailPaths]);

  useEffect(() => {
    if (virtualThumbnailPaths.length > 0) requestAnimationFrame(() => markPerf("lyceum:library-rendered"));
  }, [virtualThumbnailPaths]);

  useEffect(() => {
    if (virtualThumbnailRequests.length === 0) return;
    void window.api?.ensureThumbnails?.(virtualThumbnailRequests);
  }, [virtualThumbnailRequests]);

  const handleOpenBook = useCallback((book: BookWithThumbnail) => {
    onOpen(book.filePath, book.fileHash);
  }, [onOpen]);

  // ── Box ──────────────────────────────────────────────────────────────────
  const boxAdds = useRef(false);
  const takeBox = (box: Box) => {
    const element = scrollRef.current;
    if (!element) return;
    const touched = booksInBox(box, {
      count: books.length, columns, rowHeight, gap: viewMode === "list" ? 0 : density.gap,
      offset: virtualizerOffset, width: element.clientWidth, inset: viewMode === "list" ? 0 : 4,
    });
    onSelectBox?.(touched.map((index) => books[index]!), false, boxAdds.current);
  };
  const selectionBox = useSelectionBox({
    scrollRef,
    enabled: Boolean(onSelectBox),
    onStart: (add) => {
      boxAdds.current = add;
      onSelectBox?.([], true, add);
    },
    onChange: takeBox,
    onEmptyClick: () => onClearSelection?.(),
  });

  // ── Keyboard ─────────────────────────────────────────────────────────────
  const typed = useRef({ text: "", at: 0 });
  const onKey = (event: KeyboardEvent) => {
    if (!onSelect || books.length === 0 || event.defaultPrevented || event.altKey || isEditableTarget(event.target) || isInsideOverlay(event.target)) return;
    const target = event.target as Element;
    // Keys pressed in the toolbar or in the panels are not for the books.
    if (target !== document.body && !scrollRef.current?.contains(target)) return;
    const command = event.ctrlKey || event.metaKey;
    const current = focusIndex;
    const go = (index: number, modifiers: Partial<SelectionModifiers>, focusOnly = false) => {
      event.preventDefault();
      const book = books[index]!;
      if (focusOnly) onFocusBook?.(book);
      else onSelect(book, modifiers);
      virtualizer.scrollToIndex(Math.floor(index / columns), { align: "auto" });
    };
    const rowsInSight = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / rowHeight));
    const next = indexAfterKey(event.key, current, { count: books.length, columns, rowsInSight });
    if (next !== null) {
      // With Ctrl only the frame moves, and Ctrl+Space selects where it stops.
      go(next, { shiftKey: event.shiftKey, ctrlKey: command && event.shiftKey }, command && !event.shiftKey);
      return;
    }
    const now = Date.now();
    const typing = now - typed.current.at < TYPING_MS && typed.current.text !== "";
    if (target.closest("button, a") && (event.key === "Enter" || event.key === " ")) return;
    if (event.key === "Enter" && !command && !event.shiftKey && current >= 0) {
      event.preventDefault();
      handleOpenBook(books[current]!);
    } else if (event.key === " " && !typing) {
      if (current >= 0) go(current, { ctrlKey: command, shiftKey: event.shiftKey });
    } else if (!command && event.key.length === 1 && /[\p{L}\p{N} ]/u.test(event.key)) {
      const letter = normalizeText(event.key);
      // The same letter again goes to the next book that starts with it.
      const same = typing && typed.current.text === letter;
      const text = typing && !same ? typed.current.text + letter : letter;
      typed.current = { text, at: now };
      const start = text.length > 1 ? Math.max(0, current) : current + 1;
      const found = [...books.keys()].map((index) => (start + index) % books.length)
        .find((index) => normalizeText(getTitleWithoutExtension(books[index]!.title, books[index]!.fileType)).startsWith(text));
      if (found !== undefined) go(found, {});
    }
  };
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKeyRef.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  // React listens to the wheel passively, and this one must not scroll.
  const onDensityStepRef = useRef(onDensityStep);
  onDensityStepRef.current = onDensityStep;
  const listening = hasBooks || hasFolders;
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    let last = 0;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !onDensityStepRef.current) return;
      event.preventDefault();
      if (event.timeStamp - last < 180 || event.deltaY === 0) return;
      last = event.timeStamp;
      onDensityStepRef.current(event.deltaY < 0 ? 1 : -1);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [listening, scrollRef, viewMode]);

  const listProps = {
    ref: scrollRef,
    "data-grid-scroll": true,
    tabIndex: 0,
    role: viewMode === "list" ? "grid" : "listbox",
    "aria-multiselectable": true,
    "aria-label": t("library:page.title"),
    onPointerDown: selectionBox.onPointerDown,
    onContextMenu: (event: ReactMouseEvent) => {
      if (!onEmptyContext || (event.target as Element).closest("[data-book], button, a, input")) return;
      event.preventDefault();
      onEmptyContext(event.clientX, event.clientY);
    },
  };

  const selectedHashesRef = useRef(selectedHashes);
  selectedHashesRef.current = selectedHashes;
  const dragCount = useCallback((book: BookWithThumbnail) => {
    const files = getBookFiles(book);
    return files.some((file) => selectedHashesRef.current.has(file.fileHash)) ? selectedHashesRef.current.size : files.length;
  }, []);

  const measureStaticContent = useCallback(() => {
    const nextOffset = staticContentRef.current?.offsetHeight ?? 0;
    setVirtualizerOffset((current) =>
      Math.abs(current - nextOffset) > 1 ? nextOffset : current,
    );
  }, []);

  useLayoutEffect(() => {
    measureStaticContent();

    const element = staticContentRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(measureStaticContent);
    observer.observe(element);

    return () => observer.disconnect();
  }, [
    books.length,
    folders.length,
    gridColumns,
    gridDensity,
    compactList,
    measureStaticContent,
    topContent,
    viewMode,
  ]);

  const closeContextMenu = useCallback(() => {
    setContextMenu({ visible: false, x: 0, y: 0, folder: null });
  }, []);

  const openContextMenu = useCallback((event: ReactMouseEvent, folder: FolderInfo) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      visible: true,
      x: event.clientX,
      y: event.clientY,
      folder,
    });
  }, []);

  useEffect(() => {
    if (!contextMenu.visible) return;
    document.addEventListener("click", closeContextMenu);
    return () => document.removeEventListener("click", closeContextMenu);
  }, [closeContextMenu, contextMenu.visible]);

  const handleOpenFolder = useCallback((folderPath: string) => {
    onFolderSelect?.(folderPath);
  }, [onFolderSelect]);

  const handleDropOnFolder = useCallback(async (folderPath: string) => {
    if (!draggingBooks) return;

    try {
      const success =
        draggingBookHashes.length > 1 && onMoveBooks
          ? await onMoveBooks(draggingBookHashes, folderPath)
          : onMoveBook
            ? await onMoveBook(draggingBookHashes[0], folderPath)
            : false;

      if (success && draggingBookHashes.length === 1) {
        toast.success(t("library:folders.bookMovedToast"));
      }
    } catch {
      toast.error(t("library:folders.moveBookFailedToast"));
    } finally {
      setDragOverPath(null);
    }
  }, [draggingBookHashes, draggingBooks, onMoveBook, onMoveBooks, t]);

  const getFolderDisplayInfo = useCallback((folder: FolderInfo) => {
    const indexedInfo = getFolderBookInfo(folderBookIndex, folder);
    return {
      bookCount: getFolderBookCount(folder) || indexedInfo.bookCount,
      folderCount: folder.subfolders.length,
      previews: indexedInfo,
      readOnly: isFolderReadOnly?.(folder) ?? false,
      detail: isAbsoluteFolderPath(folder.path) ? folder.fullPath : undefined,
      isDropTarget: dragOverPath === folder.path,
    };
  }, [dragOverPath, folderBookIndex, isFolderReadOnly]);

  const canDropOnBook = useCallback((book: BookWithThumbnail) => {
    if (!onDropBooksOnBook || draggingBookHashes.length === 0) return false;
    const targetHashes = new Set(
      book.mergedBooks?.length
        ? book.mergedBooks.map((variant) => variant.fileHash)
        : [book.fileHash],
    );
    // Not onto itself, alone or among the others being dragged.
    return !draggingBookHashes.some((fileHash) => targetHashes.has(fileHash));
  }, [draggingBookHashes, onDropBooksOnBook]);

  const openDropMenu = useCallback((
    book: BookWithThumbnail,
    event: ReactDragEvent<HTMLDivElement>,
  ) => {
    if (!canDropOnBook(book)) return;
    setDropMenu({
      x: event.clientX,
      y: event.clientY,
      targetBook: book,
      sourceFileHashes: draggingBookHashes,
    });
  }, [canDropOnBook, draggingBookHashes]);

  const renderGridFolders = () => {
    if (folders.length === 0) return null;

    return (
      <section className="mb-4">
        <h2 className="mb-2 px-1 text-xs font-medium uppercase tracking-wide text-foreground-subtle">
          {t("library:folderTree.title")}
        </h2>
        <div
          className="grid items-start px-1"
          style={{
            columnGap: density.gap,
            rowGap: density.gap,
            gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))`,
          }}
        >
          {folders.map((folder) => {
            const displayInfo = getFolderDisplayInfo(folder);

            return (
              <FolderCard
                key={folder.path}
                id={folder.path}
                name={folder.name}
                detail={displayInfo.detail}
                bookCount={displayInfo.bookCount}
                folderCount={displayInfo.folderCount}
                coverPreviews={displayInfo.previews.coverPreviews}
                coverPreviewPaths={displayInfo.previews.coverPreviewPaths}
                isSelected={folderPathsEqual(folder.path, selectedFolder)}
                isEmpty={displayInfo.bookCount === 0 && displayInfo.folderCount === 0}
                isDropTarget={displayInfo.isDropTarget}
                onOpen={handleOpenFolder}
                onContextMenu={
                  displayInfo.readOnly
                    ? undefined
                    : (_, event) => {
                        if (event) openContextMenu(event, folder);
                      }
                }
                onDragOver={displayInfo.readOnly ? undefined : (event) => {
                  if (!draggingBooks) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDragOverPath(folder.path);
                }}
                onDragLeave={displayInfo.readOnly ? undefined : () => setDragOverPath(null)}
                onDrop={displayInfo.readOnly ? undefined : (event) => {
                  event.preventDefault();
                  void handleDropOnFolder(folder.path);
                }}
                fluid
              />
            );
          })}
        </div>
      </section>
    );
  };

  const renderListFolders = () => {
    if (folders.length === 0) return null;

    return (
      <div>
        {folders.map((folder) => {
          const displayInfo = getFolderDisplayInfo(folder);

          return (
            <FolderListItem
              key={folder.path}
              folder={folder}
              bookCount={displayInfo.bookCount}
              folderCount={displayInfo.folderCount}
              detail={displayInfo.detail}
              gridTemplateColumns={listGridTemplate}
              compact={compactList}
              isSelected={folderPathsEqual(folder.path, selectedFolder)}
              isDropTarget={displayInfo.isDropTarget}
              onOpen={handleOpenFolder}
              onContextMenu={
                displayInfo.readOnly
                  ? undefined
                  : (event) => openContextMenu(event, folder)
              }
              onDragOver={displayInfo.readOnly ? undefined : (event) => {
                if (!draggingBooks) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDragOverPath(folder.path);
              }}
              onDragLeave={displayInfo.readOnly ? undefined : () => setDragOverPath(null)}
              onDrop={displayInfo.readOnly ? undefined : (event) => {
                event.preventDefault();
                void handleDropOnFolder(folder.path);
              }}
            />
          );
        })}
      </div>
    );
  };

  const folderBookSeparator = hasFolders && hasBooks ? (
    <div className="my-4 border-t border-border/80" aria-hidden="true" />
  ) : null;

  const folderContextMenu = contextMenu.visible && contextMenu.folder ? (
    <FolderContextMenu
      folder={contextMenu.folder}
      x={contextMenu.x}
      y={contextMenu.y}
      onCreateFolder={(folder) => {
        closeContextMenu();
        onCreateFolder?.(folder.path);
      }}
      onImportBook={
        onImportBook
          ? (folder) => {
              closeContextMenu();
              onImportBook(folder.path);
            }
          : undefined
      }
      onRenameFolder={(folder) => {
        closeContextMenu();
        onRenameFolder?.(folder);
      }}
      onDeleteFolder={(folder) => {
        closeContextMenu();
        onDeleteFolder?.(folder);
      }}
    />
  ) : null;

  const dropActionMenu = dropMenu ? (
    <DropActionMenu
      x={dropMenu.x}
      y={dropMenu.y}
      onClose={() => setDropMenu(null)}
      onMerge={() => {
        void onDropBooksOnBook?.(dropMenu.targetBook, dropMenu.sourceFileHashes);
        setDropMenu(null);
      }}
    />
  ) : null;

  const loadingIndicator = loadingMore ? (
    <div className="flex items-center justify-center gap-2 py-4 text-xs text-foreground-subtle">
      <RefreshCw size={14} className="animate-spin" />
      {t("library:list.loadingMore")}
    </div>
  ) : null;

  const renderBook = (book: BookWithThumbnail) => {
    const shared = {
      book,
      onOpen: handleOpenBook,
      onSelect,
      onSelectFile,
      onContextSelect,
      framed: Boolean(focus?.framed) && focus?.hash === book.fileHash,
      cut: cutHashes.size > 0 && getBookFiles(book).some((file) => cutHashes.has(file.fileHash)),
      selectedFilesKey: getSelectedFilesKey(book, selectedHashes),
      dragCount,
      onDragStart,
      onDragMove,
      onDragEnd,
      canDropOnBook,
      onDropOnBook: openDropMenu,
    };
    if (viewMode === "tiles") return <BookTile key={book.id} {...shared} />;
    if (viewMode === "grid") return <BookCard key={book.id} {...shared} />;
    return (
      <BookListItem
        key={book.id}
        {...shared}
        columns={listColumns}
        gridTemplateColumns={listGridTemplate}
        compact={compactList}
        density={gridDensity}
      />
    );
  };

  const bottomContent = renderBottom?.((more) => viewMode === "list" ? (
    <div style={listMinWidth ? { minWidth: listMinWidth } : undefined}>{more.map(renderBook)}</div>
  ) : (
    <div className="grid items-start px-1" style={{ gap: density.gap, gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}>
      {more.map(renderBook)}
    </div>
  ));

  if (!hasBooks && !hasFolders) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div {...listProps} className={`${LIST_CLASS} overflow-y-auto`} style={{ scrollbarGutter: "stable" }}>
          <div ref={staticContentRef}>{topContent}</div>
          {emptyContent ?? (
            <div className={`flex flex-col items-center justify-center gap-3 ${bottomContent ? "py-8" : "min-h-72 py-20"}`}>
              <BookOpen size={22} className="text-foreground-subtle" />
              <p className="text-sm text-foreground-subtle">{t(bottomContent ? "library:list.noResults" : "library:list.empty")}</p>
            </div>
          )}
          {bottomContent}
          {selectionBox.element}
          {folderContextMenu}
          {dropActionMenu}
        </div>
      </div>
    );
  }

  if (viewMode !== "list") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div {...listProps} className={`${LIST_CLASS} overflow-y-auto`} style={{ scrollbarGutter: "stable" }}>
          <div ref={staticContentRef}>
            {topContent}
            {renderGridFolders()}
            {folderBookSeparator}
          </div>
          <div className="relative" style={{ height: rowsHeight }}>
            {virtualRows.map((virtualRow) => {
              const rowBooks = books.slice(
                virtualRow.index * gridColumns,
                virtualRow.index * gridColumns + gridColumns,
              );

              return (
                <div
                  key={virtualRow.key}
                  className="absolute left-0 top-0 grid w-full items-start px-1"
                  style={{
                    columnGap: density.gap,
                    gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))`,
                    transform: `translateY(${virtualRow.start - virtualizer.options.scrollMargin}px)`,
                  }}
                >
                  {rowBooks.map(renderBook)}
                </div>
              );
            })}
          </div>
          {loadingIndicator}
          {bottomContent}
          {selectionBox.element}
          {folderContextMenu}
          {dropActionMenu}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div {...listProps} className={`${LIST_CLASS} overflow-auto`} style={{ scrollbarGutter: "stable" }}>
        <div className="min-w-0" style={listMinWidth ? { minWidth: listMinWidth } : undefined}>
          <div ref={staticContentRef}>
            {topContent}
            <BookListHeader
              columns={listColumns}
              state={listColumnsState}
              gridTemplateColumns={listGridTemplate}
              compact={compactList}
              sort={sort}
              onSortChange={onSortChange}
              onStateChange={setStoredListColumns}
              onResizePreview={handleResizePreview}
            />
            {renderListFolders()}
            {folderBookSeparator}
          </div>

          <div className="relative" style={{ height: rowsHeight }}>
            {virtualRows.map((virtualRow) => {
              const book = books[virtualRow.index];
              if (!book) return null;

              return (
                <div
                  key={virtualRow.key}
                  className="absolute left-0 top-0 w-full"
                  style={{ transform: `translateY(${virtualRow.start - virtualizer.options.scrollMargin}px)` }}
                >
                  {renderBook(book)}
                </div>
              );
            })}
          </div>
        </div>
        {loadingIndicator}
        {bottomContent}
        {selectionBox.element}
          {folderContextMenu}
        {dropActionMenu}
      </div>
    </div>
  );
}
