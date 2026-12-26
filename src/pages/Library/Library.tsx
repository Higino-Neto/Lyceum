import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { AnimatePresence, useReducedMotion } from "motion/react";
import { RefreshCw } from "lucide-react";
import {
  BookDetailPanel,
  FileTypeFilter,
  FilterBar,
  FolderGrid,
  FolderPathBar,
  FolderTree,
  LibraryReadingPreviewPane,
  SortOption,
} from "./components";
import BookGrid, { type GridDensity, type LibraryViewMode } from "./components/BookGrid";
import { getBookFiles } from "./components/BookGrid/bookFiles";
import KindleSendPanel from "./components/KindleSendPanel";
import DriveLibraryView from "./components/drive/DriveLibraryView";
import EmptyFolder from "./components/EmptyFolder";
import LibraryWelcome from "./components/LibraryWelcome";
import LoggedBookPanel from "./components/logged-books/LoggedBookPanel";
import LoggedBooksView from "./components/logged-books/LoggedBooksView";
import ReadingSummary from "./components/logged-books/ReadingSummary";
import { useLoggedBookActions } from "./components/logged-books/useLoggedBookActions";
import SourceFolderSuggestionsDialog from "./components/folder-tree/SourceFolderSuggestionsDialog";
import DuplicateFinderDialog from "./components/DuplicateFinderDialog";
import LibraryToolbar from "./components/LibraryToolbar";
import SelectionBadge from "./components/SelectionBadge";
import BookContextMenu, { type BookMenuActions, type BookMenuTarget } from "./components/BookContextMenu";
import type { SelectionModifiers } from "./components/BookGrid/selectionModifiers";
import OutsideFiltersSection from "./components/OutsideFiltersSection";
import RecentBooksSection from "./components/RecentBooksSection";
import LibrarySidebar from "./components/LibrarySidebar";
import LibraryDetailPane, { DrawerBackdrop } from "./components/LibraryDetailPane";
import CreateFolderDialog from "./components/dialogs/CreateFolderDialog";
import FolderActionDialog, { type FolderAction } from "./components/dialogs/FolderActionDialog";
import BulkDeleteDialog from "./components/dialogs/BulkDeleteDialog";
import MergeBooksDialog from "./components/dialogs/MergeBooksDialog";
import SyncToLibraryDialog, { type SyncRequest } from "./components/dialogs/SyncToLibraryDialog";
import { useLibraryLayout } from "./hooks/useLibraryLayout";
import { useLibrarySelection } from "./hooks/useLibrarySelection";
import { useBookDrag } from "./hooks/useBookDrag";
import { useLibraryClipboard } from "./hooks/useLibraryClipboard";
import { useBookOpening, usbLibraryApi } from "./hooks/useBookOpening";
import { useLibraryOverview } from "./hooks/useLibraryOverview";
import { useBookActions } from "./hooks/useBookActions";
import useBooks from "./useBooks";
import type { BookFacets } from "../../core/library/catalog";
import { FilterChips } from "../../features/library/catalog/LibraryFilters";
import NameDialog, { type NameRequest } from "../../features/library/catalog/NameDialog";
import { showMetadataChanged } from "../../features/library/catalog/undoToast";
import MetadataEditor from "../../features/library/metadata-editor/MetadataEditor";
import { useCatalog } from "../../features/library/catalog/useCatalog";
import ImportBookDialog from "../../components/ImportBookDialog";
import type { BookWithThumbnail, FolderInfo, LibrarySection, ReadingStatus } from "../../types/LibraryTypes";
import { getFolderChildren, normalizeFolderPath } from "./utils";
import { useConversionQueue } from "../../contexts/ConversionQueueContext";
import { LIBRARY_STATUS_FILTER_VALUES } from "../../lib/readingStatus";
import { useTranslation } from "../../i18n";
import { useAppSettings } from "../../contexts/AppSettingsContext";
import { LibraryProvider, useLibraryContext } from "../../contexts/LibraryContext";
import { useFolderDragDrop } from "../../hooks/useFolderDragDrop";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useBetaFeature } from "../../features/feature-flags/betaFeatures";
import { sendDesktopBooksToDevices } from "../../features/device-sync/useDesktopDeviceSync";
import { useCoverEditing } from "../../features/library/cover/useCoverEditing";
import { buildLibraryQuery } from "../../features/library/application/libraryQuery";
import { buildDisplayBooks, type MergedBookCacheEntry } from "../../features/library/model/libraryView";
import { useFileDrop } from "./hooks/useFileDrop";
import { useSelectionShortcuts } from "./hooks/useSelectionShortcuts";
import type { ReadingLaunchState } from "../ReadingPage/ReadingPage";

const normalizeRootPath = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/g, "").toLowerCase();

function LibraryContent() {
  const { t } = useTranslation();
  const { prepareBooks } = useConversionQueue();
  const { settings } = useAppSettings();
  const osReducedMotion = useReducedMotion();
  const reduceMotion = Boolean(osReducedMotion || settings.reducedEffects);
  const {
    folderStructure,
    selectedFolder,
    libraryRoots,
    libraryFolders,
    watchFolderPaths,
    refreshFolders,
    selectFolder,
  } = useLibraryContext();
  const electronApiAvailable = !!window.api?.listBooks;
  const layout = useLibraryLayout();
  const { sidebarIsDrawer, rightPanelsAreDrawer, setShowSidebar } = layout;

  // ── View and filters ─────────────────────────────────────────────────────
  const [viewMode, setViewMode] = useLocalStorage<LibraryViewMode>("library_viewMode", "grid");
  const [gridDensity, setGridDensity] = useLocalStorage<GridDensity>("library_gridDensity", "comfortable");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [folderGridCollapsed, setFolderGridCollapsed] = useLocalStorage("library_folderGridCollapsed", false);
  const [sort, setSort] = useLocalStorage<SortOption>("library_sort", "recent_desc");
  const [fileTypeFilter, setFileTypeFilter] = useLocalStorage<FileTypeFilter[]>("library_fileTypes", []);
  // Eye filters: which statuses are visible in the grid. By default only
  // files marked "not a book" are hidden.
  const [visibleStatuses, setVisibleStatuses] = useLocalStorage<ReadingStatus[]>(
    "library_visibleStatuses",
    ["reading", "want_to_read", "read", "paused", "unknown"],
  );
  const [activeSection, setActiveSection] = useLocalStorage<LibrarySection>("library_activeSection", "synced");
  const usbSection = activeSection === "usb";
  const catalog = useCatalog(electronApiAvailable, showMetadataChanged);
  const [facets, setFacets] = useLocalStorage<BookFacets>("library_facets", {});
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const driveEnabled = useBetaFeature("googleDrive");
  const loggedEnabled = useBetaFeature("loggedBooks");
  const [driveOpenState, setDriveOpen] = useState(false);
  const driveOpen = driveEnabled && driveOpenState;

  // Searching hides the legacy folder grid so results are visible at once.
  const searchWasActiveRef = useRef(false);
  useEffect(() => {
    const searchIsActive = deferredSearch.trim().length > 0;
    if (searchIsActive && !searchWasActiveRef.current) setFolderGridCollapsed(true);
    searchWasActiveRef.current = searchIsActive;
  }, [deferredSearch, setFolderGridCollapsed]);

  // ── Data ─────────────────────────────────────────────────────────────────
  const bookQuery = useMemo(
    () => buildLibraryQuery({
      section: activeSection,
      search: deferredSearch,
      sort,
      fileTypes: fileTypeFilter,
      selectedFolder,
      includeSubfolders: settings.showSubfolderBooks,
      visibleStatuses,
      facets: usbSection ? undefined : facets,
    }),
    [facets, usbSection, activeSection, deferredSearch, fileTypeFilter, selectedFolder, settings.showSubfolderBooks, sort, visibleStatuses],
  );
  const { books, counts, hasMore, loading, loadingMore, handleSync, fetchNextPage, refreshBooks } = useBooks(bookQuery);
  const { folderBookCounts, recentBooks, refreshLibraryState } = useLibraryOverview({
    enabled: electronApiAvailable,
    refreshBooks,
    refreshFolders,
  });

  const mergedBookCacheRef = useRef(new Map<string, MergedBookCacheEntry>());
  const displayBooks = useMemo(() => {
    const result = buildDisplayBooks({
      section: activeSection,
      books,
      search: deferredSearch,
      fileTypes: fileTypeFilter,
      readingStatuses: visibleStatuses,
      sort,
      previousCache: mergedBookCacheRef.current,
    });
    mergedBookCacheRef.current = result.cache;
    return result.books;
  }, [activeSection, books, deferredSearch, fileTypeFilter, visibleStatuses, sort]);
  const displayBooksRef = useRef<BookWithThumbnail[]>([]);
  displayBooksRef.current = displayBooks;

  const visibleFolders = useMemo(
    () => (usbSection ? [] : getFolderChildren(folderStructure, selectedFolder)),
    [usbSection, folderStructure, selectedFolder],
  );
  const unifiedLibraryView = settings.unifiedLibraryView && !usbSection;

  // ── Panels, selection, drag ──────────────────────────────────────────────
  const [selectedBook, setSelectedBook] = useState<BookWithThumbnail | null>(null);
  const [readingPreviewOpen, setReadingPreviewOpen] = useState(false);
  const [readingPreviewTab, setReadingPreviewTab] = useState<ReadingLaunchState | null>(null);
  /** Files the Kindle panel is open for. */
  const [kindleFiles, setKindleFiles] = useState<BookWithThumbnail[]>([]);
  const kindlePanelOpen = kindleFiles.length > 0;
  const folderDragDrop = useFolderDragDrop();
  const { clearDrag } = folderDragDrop;

  const selection = useLibrarySelection({ displayBooksRef, selectedBook, onClear: clearDrag });
  const { selectedHashes, selectedFiles, getSelectedFile, resetSelection, clearSelection } = selection;
  const [bookMenu, setBookMenu] = useState<BookMenuTarget | null>(null);
  const bookDrag = useBookDrag({ folderDragDrop, displayBooksRef, selectedHashes });

  const closeReadingPreview = useCallback(() => {
    setReadingPreviewOpen(false);
    setReadingPreviewTab(null);
  }, []);

  // ── Dialogs ──────────────────────────────────────────────────────────────
  const [deletingFiles, setDeletingFiles] = useState<BookWithThumbnail[]>([]);
  const [editingBooks, setEditingBooks] = useState<BookWithThumbnail[]>([]);
  /** The editor opens already looking for covers. */
  const [searchCovers, setSearchCovers] = useState(false);
  const [mergingFiles, setMergingFiles] = useState<BookWithThumbnail[]>([]);
  /** Files waiting for the folder being created. */
  const filesForNewFolderRef = useRef<BookWithThumbnail[]>([]);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [findingFolders, setFindingFolders] = useState(false);
  const [syncRequest, setSyncRequest] = useState<SyncRequest | null>(null);
  /** Import target; undefined while the import dialog is closed. */
  const [importTarget, setImportTarget] = useState<string | null | undefined>(undefined);
  /** Parent of the folder being created; undefined while the dialog is closed. */
  const [createFolderParent, setCreateFolderParent] = useState<string | null | undefined>(undefined);
  const [folderAction, setFolderAction] = useState<FolderAction | null>(null);

  // ── Actions ──────────────────────────────────────────────────────────────
  const findFile = useCallback((fileHash: string) => (
    getSelectedFile(fileHash) ||
    books.find((candidate) => candidate.fileHash === fileHash) ||
    displayBooksRef.current.flatMap(getBookFiles).find((candidate) => candidate.fileHash === fileHash)
  ), [books, getSelectedFile]);

  const actions = useBookActions({ findFile, refreshLibraryState, selectedBook, setSelectedBook });
  const { moveBook, moveBooks } = actions;

  const { openBookForReading, openInReader, openBook, openForLearning } = useBookOpening({
    fromUsb: usbSection,
    onBookRelocated: refreshBooks,
  });

  const copyFiles = useLibraryClipboard({ selectedHashes, selectedFolder, moveBooks, clearSelection, refreshLibraryState });

  const sourceRootPaths = useMemo(
    () => libraryRoots.filter((root) => root.type === "source").map((root) => normalizeRootPath(root.path)),
    [libraryRoots],
  );

  const [loggedOpenState, setLoggedOpen] = useState(false);
  const [selectedLoggedId, setSelectedLoggedId] = useState<string | null>(null);
  const logged = useLoggedBookActions({
    enabled: loggedEnabled,
    onMerged: (file) => {
      setSelectedLoggedId(null);
      setSelectedBook(file as unknown as BookWithThumbnail);
      void refreshLibraryState();
    },
  });
  const loggedCount = logged.external.length + logged.linked.length;
  const loggedOpen = loggedEnabled && loggedOpenState;
  const selectedLogged = loggedOpen ? logged.external.find(({ book }) => book.id === selectedLoggedId) ?? null : null;

  /** Leaves Drive and closes everything tied to the books on screen. */
  const resetBookView = useCallback(() => {
    setDriveOpen(false);
    setLoggedOpen(false);
    setSelectedLoggedId(null);
    setSelectedBook(null);
    resetSelection();
    clearDrag();
    setKindleFiles([]);
    setBookMenu(null);
  }, [clearDrag, resetSelection]);

  const handleFolderSelect = useCallback((folderPath: string | null) => {
    resetBookView();
    selectFolder(folderPath);
    if (sidebarIsDrawer) setShowSidebar(false);

    const normalized = folderPath ? normalizeRootPath(folderPath) : null;
    const inSourceRoot = normalized !== null &&
      sourceRootPaths.some((root) => normalized === root || normalized.startsWith(`${root}/`));
    if (folderPath && watchFolderPaths.has(folderPath)) {
      setActiveSection("unsynced");
    } else if (inSourceRoot || (folderPath === null && watchFolderPaths.size === 0)) {
      setActiveSection("synced");
    }
  }, [resetBookView, selectFolder, setActiveSection, setShowSidebar, sidebarIsDrawer, sourceRootPaths, watchFolderPaths]);

  const handleSectionChange = useCallback((section: LibrarySection) => {
    resetBookView();
    setActiveSection(section);
  }, [resetBookView, setActiveSection]);

  const openDrive = useCallback(() => {
    resetBookView();
    setDriveOpen(true);
    if (sidebarIsDrawer) setShowSidebar(false);
  }, [resetBookView, setShowSidebar, sidebarIsDrawer]);

  const openLoggedBooks = useCallback(() => {
    resetBookView();
    setLoggedOpen(true);
    if (sidebarIsDrawer) setShowSidebar(false);
  }, [resetBookView, setShowSidebar, sidebarIsDrawer]);

  // The file's link may be newer than the copy of the book held by the selection.
  const selectedBookId = selectedBook ? logged.files.find((file) => file.fileHash === selectedBook.fileHash)?.bookId ?? selectedBook.bookId : null;
  const selectedTotals = selectedBookId ? logged.totals.get(selectedBookId) : undefined;
  const selectedRecord = selectedBookId ? logged.books.find((book) => book.id === selectedBookId) : undefined;

  const toggleStatusVisibility = useCallback((status: ReadingStatus) => {
    setVisibleStatuses((current) =>
      current.includes(status) ? current.filter((value) => value !== status) : [...current, status]);
  }, [setVisibleStatuses]);

  const handleOpenPreview = useCallback(async (book: BookWithThumbnail) => {
    if (readingPreviewOpen) {
      closeReadingPreview();
      return;
    }
    if (!book.filePath) {
      toast.error(t("library:toasts.filePathNotFound"));
      return;
    }
    const launchState = await openBookForReading(book.filePath, book.fileHash);
    if (!launchState) return;
    setReadingPreviewOpen(true);
    setReadingPreviewTab(launchState);
    if (rightPanelsAreDrawer) setSelectedBook(null);
  }, [closeReadingPreview, openBookForReading, readingPreviewOpen, rightPanelsAreDrawer, t]);

  const handleDropBooksOnBook = async (targetBook: BookWithThumbnail, sourceFileHashes: string[]) => {
    try {
      await actions.mergeFiles([...sourceFileHashes, ...getBookFiles(targetBook).map((file) => file.fileHash)]);
    } finally {
      clearDrag();
    }
  };

  const handleUnmergeBook = async (book: BookWithThumbnail) => {
    if (await actions.unmergeBook(book)) clearSelection();
  };

  const handleFolderDeleted = (folder: FolderInfo) => {
    const selected = normalizeFolderPath(selectedFolder);
    const deleted = normalizeFolderPath(folder.path);
    if (selected === deleted || selected.startsWith(`${deleted}/`)) handleFolderSelect(null);
  };

  const confirmSyncToLibrary = async (request: SyncRequest, targetFolder: string | undefined) => {
    await handleSync(request.fileHash, request.action, targetFolder);
    setSyncRequest(null);
    await refreshLibraryState();
  };

  // Async because the folder tree awaits it before closing its menu.
  const openImportDialog = async (targetFolder: string | null) => setImportTarget(targetFolder);

  const handleImportConfirm = async (action: "move" | "copy") => {
    const result = await window.api.importPdf(importTarget ?? null, action);
    setImportTarget(undefined);
    if (!result.canceled) showImported(result);
  };

  const showImported = (result: { success: boolean; imported?: string[]; errors: string[] }) => {
    const count = result.imported?.length ?? 0;
    if (count > 0) toast.success(t("library:toasts.booksAdded", { count }));
    if (result.errors.length > 0 || !result.success) {
      toast.error(result.errors.join(", ") || t("library:toasts.importBookFailed"));
    } else if (count === 0) {
      toast.error(t("library:toasts.nothingToAdd"));
    }
    if (count > 0) void refreshLibraryState();
  };

  const fileDrop = useFileDrop({
    enabled: !usbSection && !driveOpen && !loggedOpen && folderDragDrop.draggedBooks.length === 0,
    onFiles: (paths) => void window.api.importFiles(paths, selectedFolder).then(showImported),
  });

  const openConversion = (files: BookWithThumbnail[]) => {
    if (files.length === 0) return;
    prepareBooks(files);
    window.dispatchEvent(new CustomEvent("lyceum:open-conversion"));
  };

  const [sendingToDevices, setSendingToDevices] = useState(false);
  const sendToDevices = async (files: BookWithThumbnail[]) => {
    if (sendingToDevices) return;
    setSendingToDevices(true);
    try {
      await sendDesktopBooksToDevices(files.map((file) => ({
        fileHash: file.fileHash,
        fileName: file.filePath.split(/[\\/]/).pop() || file.title,
      })));
    } finally {
      setSendingToDevices(false);
    }
  };

  const openKindlePanel = (files: BookWithThumbnail[]) => {
    setSelectedBook(null);
    setReadingPreviewOpen(false);
    setKindleFiles(files);
  };

  const [regeneratingAllThumbnails, setRegeneratingAllThumbnails] = useState(false);
  const regenerateAllThumbnails = async () => {
    if (!window.api?.regenerateAllThumbnails || regeneratingAllThumbnails) return;
    setRegeneratingAllThumbnails(true);
    try {
      const result = await window.api.regenerateAllThumbnails();
      toast.success(t("library:toasts.thumbnailsQueued", { count: result.queued }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("library:toasts.queueThumbnailsFailed"));
    } finally {
      setRegeneratingAllThumbnails(false);
    }
  };

  const openLibraryFolder = () => {
    if (usbSection) {
      void usbLibraryApi().scanUsbBooks?.();
      return;
    }
    // The main process already surfaces open failures.
    void window.api.openLibraryFolder().catch(() => undefined);
  };

  const hashesOf = (files: BookWithThumbnail[]) => files.map((file) => file.fileHash);

  const runMergeBooks = async () => {
    if (await actions.mergeFiles(hashesOf(mergingFiles))) {
      clearSelection();
      setSelectedBook(null);
      setMergingFiles([]);
    }
  };

  const runBulkDelete = async (deleteFiles: boolean) => {
    await actions.removeFiles(hashesOf(deletingFiles), deleteFiles);
    setDeletingFiles([]);
    clearSelection();
  };

  const cover = useCoverEditing({
    onSearchWeb: (file) => { setSearchCovers(true); setEditingBooks([file]); },
    // The book in the panel is read again only when it is the one that changed.
    onChanged: (fileHash) => (selectedBook ? actions.refreshSelectedBook(fileHash) : refreshLibraryState()),
  });

  const menuActions: BookMenuActions = {
    open: (file) => void openInReader(file.filePath, file.fileHash),
    openNotes: (file) => void openBook(file, { openNotebook: true }),
    openLearning: openForLearning,
    showDetails: setSelectedBook,
    select: selection.addToSelection,
    setStatus: (files, status) => void actions.setStatusForFiles(hashesOf(files), status),
    setRating: (files, rating) => void actions.setRatingForFiles(hashesOf(files), rating),
    editMetadata: setEditingBooks,
    coverActions: cover.actionsFor,
    restoreCovers: (files) => void actions.regenerateThumbnails(hashesOf(files)),
    convert: openConversion,
    sendToKindle: openKindlePanel,
    sendToDevices: (files) => void sendToDevices(files),
    move: (files, folder) => void moveBooks(hashesOf(files), folder).then((moved) => { if (moved) clearSelection(); }),
    moveToNewFolder: (files) => {
      filesForNewFolderRef.current = files;
      setCreateFolderParent(null);
    },
    copyFiles: (files) => copyFiles(hashesOf(files)),
    showInFolder: (file) => void window.api.showBookInFolder(file.filePath),
    merge: setMergingFiles,
    separate: (files) => void actions.separateFiles(files).then(clearSelection),
    remove: setDeletingFiles,
  };

  // The right button opens the menu; with Ctrl or Shift held it selects, like the left one.
  const openBookMenu = (book: BookWithThumbnail, modifiers?: SelectionModifiers) => {
    if (!modifiers) return;
    if (modifiers.ctrlKey || modifiers.shiftKey) selection.toggleSelection(book, modifiers);
    else setBookMenu({ x: modifiers.x ?? 0, y: modifiers.y ?? 0, book, ...selection.filesForMenu(book) });
  };
  const openBookMenuRef = useRef(openBookMenu);
  openBookMenuRef.current = openBookMenu;
  // Cards keep the handler of their first render.
  const handleBookMenu = useCallback((book: BookWithThumbnail, modifiers?: SelectionModifiers) => openBookMenuRef.current(book, modifiers), []);

  useSelectionShortcuts({
    active: selectedFiles.length > 0,
    onSelectAll: () => { if (!driveOpen && !loggedOpen) selection.selectAll(displayBooks); },
    onClear: clearSelection,
    onEdit: usbSection ? undefined : () => setEditingBooks(selectedFiles),
    onRemove: () => setDeletingFiles(selectedFiles),
  });

  if (!electronApiAvailable) {
    return (
      <div className="lyceum-page-library flex h-full min-h-0 items-center justify-center bg-background p-6 text-foreground">
        <div className="max-w-md rounded-sm border border-border bg-surface p-5 text-sm text-foreground">
          <h1 className="mb-2 text-base font-semibold text-foreground">{t("library:page.electronUnavailable")}</h1>
          <p className="text-foreground-muted">{t("library:page.electronUnavailableHint")}</p>
        </div>
      </div>
    );
  }

  // The folder grid and its "New folder / Add book" bar are deprecated (opt-in from
  // Settings → Library). By default only a compact breadcrumb remains.
  const libraryIsEmpty = activeSection === "synced" && Object.keys(facets).length === 0 && selectedFolder === null && !deferredSearch.trim()
    && counts.synced === 0 && Object.keys(folderBookCounts).length === 0;
  const legacyFolderGrid = settings.legacyFolderGridEnabled === true;
  const bookGridTopContent = (
    <>
      {!usbSection && (
        <section className={legacyFolderGrid && !unifiedLibraryView ? "mb-5 border-b border-border pb-4" : "mb-3"}>
          <FolderPathBar
            folders={folderStructure}
            selectedFolder={selectedFolder}
            onFolderSelect={handleFolderSelect}
            variant={legacyFolderGrid ? "default" : "compact"}
            onCreateFolder={legacyFolderGrid ? setCreateFolderParent : undefined}
            onImportBook={legacyFolderGrid ? openImportDialog : undefined}
          />
          {!unifiedLibraryView && legacyFolderGrid && (
            <FolderGrid
              folders={visibleFolders}
              onFolderSelect={handleFolderSelect}
              books={displayBooks}
              selectedFolder={selectedFolder}
              draggingBookHashes={folderDragDrop.draggedBooks}
              onCreateFolder={setCreateFolderParent}
              onImportBook={openImportDialog}
              onRenameFolder={(folder) => setFolderAction({ mode: "rename", folder })}
              onDeleteFolder={(folder) => setFolderAction({ mode: "delete", folder })}
              onMoveBook={moveBook}
              onMoveBooks={moveBooks}
              collapsed={folderGridCollapsed}
              onCollapsedChange={setFolderGridCollapsed}
            />
          )}
        </section>
      )}
      {!usbSection && settings.showContinueReading && (
        <RecentBooksSection books={recentBooks} onOpen={(book) => void openInReader(book.filePath, book.fileHash)} />
      )}
    </>
  );

  return (
    <div className="lyceum-page-library relative flex h-full min-h-0 overflow-hidden bg-background p-1 text-foreground xs:p-2">
      <LibrarySidebar
        open={layout.showSidebar}
        drawer={sidebarIsDrawer}
        width={layout.sidebarWidth}
        onClose={() => setShowSidebar(false)}
        onResizeStart={(event) => layout.startPaneResize("sidebar", event)}
      >
        <FolderTree
          selectedFolder={selectedFolder}
          onFolderSelect={handleFolderSelect}
          folderBookCounts={folderBookCounts}
          includeSubfolders={settings.showSubfolderBooks}
          onFoldersChanged={refreshLibraryState}
          onMoveBook={moveBook}
          onMoveBooks={moveBooks}
          draggingBookHashes={folderDragDrop.draggedBooks}
          onImportBook={openImportDialog}
          visibleStatuses={visibleStatuses}
          driveSelected={driveOpen}
          onDriveSelect={driveEnabled ? openDrive : undefined}
          externalBookCount={loggedEnabled ? loggedCount : 0}
          externalSelected={loggedOpen}
          onExternalSelect={openLoggedBooks}
          onToggleStatus={toggleStatusVisibility}
        />
      </LibrarySidebar>

      <div
        data-library-shell
        className={`lyceum-library-shell flex h-full min-w-0 flex-1 overflow-hidden rounded-sm border border-border bg-background ${
          layout.showSidebar && !sidebarIsDrawer ? "ml-2" : ""
        }`}
      >
        <div className="flex h-full min-w-0 flex-1 flex-col">
          <LibraryToolbar
            activeSection={activeSection}
            onSectionChange={handleSectionChange}
            counts={counts}
            showSidebar={layout.showSidebar}
            onToggleSidebar={() => setShowSidebar(!layout.showSidebar)}
            onOpenFolder={openLibraryFolder}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            gridDensity={gridDensity}
            onGridDensityChange={setGridDensity}
            compact={layout.compactHeader}
            onFindDuplicates={() => setDuplicatesOpen(true)}
            onFindFolders={typeof window.api?.suggestSourceFolders === "function" ? () => setFindingFolders(true) : undefined}
            regeneratingThumbnails={regeneratingAllThumbnails}
            onRegenerateThumbnails={regenerateAllThumbnails}
            selection={selectedFiles.length > 0 && (
              <SelectionBadge
                count={selectedFiles.length}
                onSelectAll={() => selection.selectAll(displayBooks)}
                onOpenMenu={(x, y) => setBookMenu({ x, y, book: selectedFiles[0]!, files: selectedFiles, selection: true })}
                onClear={clearSelection}
              />
            )}
          />

          <main
            className={`flex min-h-0 flex-1 flex-col overflow-hidden p-2 sm:p-4 ${fileDrop.over ? "bg-primary/5 ring-2 ring-inset ring-primary" : ""}`}
            {...fileDrop.handlers}
          >
            {driveOpen ? (
              <DriveLibraryView onClose={() => setDriveOpen(false)} />
            ) : loggedOpen ? (
              <LoggedBooksView
                actions={logged}
                search={search}
                onSearchChange={setSearch}
                viewMode={viewMode}
                gridDensity={gridDensity}
                selectedId={selectedLoggedId}
                selectedHash={selectedBook?.fileHash ?? null}
                onSelect={({ book }) => {
                  setSelectedBook(null);
                  setSelectedLoggedId(book.id);
                }}
                onSelectFile={(file) => {
                  setSelectedLoggedId(null);
                  setSelectedBook(file as unknown as BookWithThumbnail);
                }}
                onOpenFile={(file) => void openInReader(file.filePath, file.fileHash)}
                onLeave={() => handleFolderSelect(null)}
              />
            ) : (
              <>
                <div className="flex-shrink-0 border-border">
                  <FilterBar
                    search={search}
                    onSearchChange={setSearch}
                    sort={sort}
                    onSortChange={setSort}
                    fileType={fileTypeFilter}
                    onFileTypeChange={setFileTypeFilter}
                    facets={!usbSection && catalog.available ? { catalog, value: facets, onChange: setFacets, onAskName: setNameRequest } : undefined}
                  />
                  <FilterChips value={usbSection ? {} : facets} onChange={setFacets} fileType={fileTypeFilter} onFileTypeChange={setFileTypeFilter} />
                </div>

                {loading ? (
                  <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-foreground-subtle" role="status">
                    <RefreshCw size={16} className="animate-spin" aria-hidden />
                    {t("library:page.loading")}
                  </div>
                ) : (
                  <BookGrid
                    books={displayBooks}
                    viewMode={viewMode}
                    gridDensity={gridDensity}
                    sort={usbSection ? undefined : sort}
                    onSortChange={usbSection ? undefined : (nextSort) => setSort(nextSort as SortOption)}
                    onOpen={openInReader}
                    onSync={activeSection === "unsynced" ? (fileHash, action) => setSyncRequest({ fileHash, action }) : undefined}
                    onDelete={activeSection === "unsynced" ? actions.deleteBook : undefined}
                    showSyncActions={activeSection === "unsynced"}
                    onBookClick={setSelectedBook}
                    selectedBookId={selectedBook?.id}
                    onDragStart={bookDrag.handleBookDragStart}
                    onDragMove={bookDrag.handleBookDragMove}
                    onDragEnd={bookDrag.handleBookDragEnd}
                    selectionMode={selectedHashes.size > 0}
                    selectedHashes={selectedHashes}
                    selectedCount={selectedHashes.size}
                    onToggleSelection={selection.toggleSelection}
                    onContextSelect={handleBookMenu}
                    onToggleFile={selection.toggleFileSelection}
                    hasMore={hasMore}
                    loadingMore={loadingMore}
                    onLoadMore={fetchNextPage}
                    topContent={bookGridTopContent}
                    bottomContent={!usbSection && deferredSearch.trim() && !hasMore ? (showBooks) => (
                      <OutsideFiltersSection search={deferredSearch} sort={sort} shown={displayBooks} showBooks={showBooks} />
                    ) : undefined}
                    emptyContent={libraryIsEmpty ? <LibraryWelcome onAddFiles={() => setImportTarget(null)} onAdded={refreshLibraryState} /> : usbSection || Object.keys(facets).length > 0 || deferredSearch.trim() || fileTypeFilter.length > 0 ? undefined : (
                      <EmptyFolder
                        section={activeSection}
                        folderPath={selectedFolder}
                        folders={visibleFolders}
                        onFolderSelect={handleFolderSelect}
                        onShowAll={() => setVisibleStatuses([...LIBRARY_STATUS_FILTER_VALUES])}
                      />
                    )}
                    folders={unifiedLibraryView ? visibleFolders : undefined}
                    onFolderSelect={unifiedLibraryView ? handleFolderSelect : undefined}
                    selectedFolder={selectedFolder}
                    draggingBookHashes={folderDragDrop.draggedBooks}
                    onCreateFolder={setCreateFolderParent}
                    onImportBook={openImportDialog}
                    onRenameFolder={(folder) => setFolderAction({ mode: "rename", folder })}
                    onDeleteFolder={(folder) => setFolderAction({ mode: "delete", folder })}
                    onMoveBook={moveBook}
                    onMoveBooks={moveBooks}
                    onDropBooksOnBook={handleDropBooksOnBook}
                  />
                )}
              </>
            )}
          </main>
        </div>

        <LibraryDetailPane
          open={Boolean(selectedBook ?? selectedLogged) && !kindlePanelOpen}
          drawer={rightPanelsAreDrawer}
          width={layout.detailPanelWidth}
          reduceMotion={reduceMotion}
          onClose={() => { setSelectedBook(null); setSelectedLoggedId(null); }}
          onResizeStart={(event) => layout.startPaneResize("details", event)}
        >
          {!selectedBook && selectedLogged && (
            <LoggedBookPanel entry={selectedLogged} actions={logged} onClose={() => setSelectedLoggedId(null)} />
          )}
          {selectedBook && (
            <BookDetailPanel
              book={selectedBook}
              onClose={() => setSelectedBook(null)}
              onOpenReader={(book = selectedBook) => openBook(book)}
              onOpenPreview={(book = selectedBook) => void handleOpenPreview(book)}
              onOpenNotes={(book = selectedBook) => openBook(book, { openNotebook: true })}
              onOpenLearning={usbSection ? undefined : (book = selectedBook) => openForLearning(book)}
              onConvert={(book) => openConversion([book])}
              onDelete={actions.handleBookDeleted}
              onDissolve={handleUnmergeBook}
              onRemoveVariant={actions.removeVariant}
              onRefresh={actions.refreshSelectedBook}
              readOnly={usbSection}
              previewOpen={readingPreviewOpen}
              readingSummary={selectedTotals && <ReadingSummary totals={selectedTotals} totalPages={selectedRecord?.total_pages || selectedBook.numPages || null} />}
            />
          )}
        </LibraryDetailPane>

        <DrawerBackdrop
          open={readingPreviewOpen && !kindlePanelOpen && rightPanelsAreDrawer}
          label={t("library:page.closePreview")}
          reduceMotion={reduceMotion}
          onClose={closeReadingPreview}
        />
        <AnimatePresence initial={false}>
          {readingPreviewOpen && !kindlePanelOpen && (
          <LibraryReadingPreviewPane
            width={layout.readingPreviewWidth}
            drawer={rightPanelsAreDrawer}
            incomingTab={readingPreviewTab}
            onIncomingTabConsumed={() => setReadingPreviewTab(null)}
            onClose={closeReadingPreview}
            onResizeStart={(event) => layout.startPaneResize("preview", event)}
          />
          )}
        </AnimatePresence>

        {kindlePanelOpen && (
          <KindleSendPanel books={kindleFiles} onClose={() => setKindleFiles([])} onSent={refreshLibraryState} />
        )}
      </div>

      <MetadataEditor
        open={editingBooks.length > 0}
        books={editingBooks}
        searchNow={searchCovers}
        onClose={() => { setEditingBooks([]); setSearchCovers(false); }}
        onSaved={(hashes) => {
          clearSelection();
          if (selectedBook) void actions.refreshSelectedBook(hashes.get(selectedBook.fileHash) ?? selectedBook.fileHash);
          else void refreshLibraryState();
        }}
      />
      <NameDialog request={nameRequest} onClose={() => setNameRequest(null)} />
      <CreateFolderDialog
        parentPath={createFolderParent}
        onClose={() => { setCreateFolderParent(undefined); filesForNewFolderRef.current = []; }}
        onCreated={(path) => { if (filesForNewFolderRef.current.length > 0) menuActions.move(filesForNewFolderRef.current, path); }}
      />
      {cover.dialog}
      {bookMenu && (
        <BookContextMenu target={bookMenu} folders={libraryFolders} readOnly={usbSection} busy={actions.busy || sendingToDevices} actions={menuActions} onClose={() => setBookMenu(null)} />
      )}
      <FolderActionDialog action={folderAction} onClose={() => setFolderAction(null)} onDeleted={handleFolderDeleted} />
      <ImportBookDialog
        isOpen={importTarget !== undefined}
        targetFolderName={importTarget || ""}
        onImport={handleImportConfirm}
        onClose={() => setImportTarget(undefined)}
      />
      {logged.dialogs}
      <SourceFolderSuggestionsDialog open={findingFolders} onClose={() => setFindingFolders(false)} onAdded={refreshLibraryState} />
      <DuplicateFinderDialog
        open={duplicatesOpen}
        onClose={() => setDuplicatesOpen(false)}
        onLibraryChanged={refreshLibraryState}
      />
      <BulkDeleteDialog
        open={deletingFiles.length > 0}
        count={deletingFiles.length}
        busy={actions.busy}
        onConfirm={(deleteFiles) => void runBulkDelete(deleteFiles)}
        onCancel={() => setDeletingFiles([])}
      />
      <MergeBooksDialog
        open={mergingFiles.length > 0}
        count={mergingFiles.length}
        busy={actions.busy}
        onConfirm={() => void runMergeBooks()}
        onCancel={() => setMergingFiles([])}
      />
      <SyncToLibraryDialog
        request={syncRequest}
        defaultFolder={selectedFolder || libraryFolders[0] || ""}
        folders={libraryFolders}
        onConfirm={(request, targetFolder) => void confirmSyncToLibrary(request, targetFolder)}
        onClose={() => setSyncRequest(null)}
      />
    </div>
  );
}

export default function Library() {
  return (
    <LibraryProvider>
      <LibraryContent />
    </LibraryProvider>
  );
}
