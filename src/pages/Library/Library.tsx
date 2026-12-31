import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { AnimatePresence, useReducedMotion } from "motion/react";
import { MonitorSmartphone, RefreshCw } from "lucide-react";
import {
  BookDetailPanel,
  FileTypeFilter,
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
import { useLoggedBookActions } from "./components/logged-books/useLoggedBookActions";
import SourceFolderSuggestionsDialog from "./components/folder-tree/SourceFolderSuggestionsDialog";
import DuplicateFinderDialog from "./components/DuplicateFinderDialog";
import LibraryToolbar from "./components/LibraryToolbar";
import { zoomView } from "./components/viewOptions";
import LibraryBackgroundMenu from "./components/LibraryBackgroundMenu";
import FolderDetails, { useFolderOverview } from "./components/details/FolderDetails";
import SelectionDetails, { groupBooks } from "./components/details/SelectionDetails";
import BookContextMenu, { type BookMenuActions, type BookMenuTarget } from "./components/BookContextMenu";
import type { SelectionModifiers } from "./components/BookGrid/selectionModifiers";
import OutsideFiltersSection from "./components/OutsideFiltersSection";
import RecentBooksSection from "./components/RecentBooksSection";
import LibrarySidebar from "./components/LibrarySidebar";
import LibraryDetailPane, { DrawerBackdrop } from "./components/LibraryDetailPane";
import CreateFolderDialog from "./components/dialogs/CreateFolderDialog";
import FolderActionDialog, { type FolderAction } from "./components/dialogs/FolderActionDialog";
import BulkDeleteDialog from "./components/dialogs/BulkDeleteDialog";
import JoinBooksDialog from "./components/dialogs/JoinBooksDialog";
import { bookKeyOf } from "../../core/library/library-books";
import { sumTotals } from "../../features/reading-log/useLoggedBooks";
import SyncToLibraryDialog, { type SyncRequest } from "./components/dialogs/SyncToLibraryDialog";
import { useLibraryLayout } from "./hooks/useLibraryLayout";
import { useLibrarySelection } from "./hooks/useLibrarySelection";
import { isDeviceBook, isEditableBook } from "../../features/kindle/deviceSending";
import { useDeviceShelf, type DevicePlace } from "./hooks/useDeviceShelf";
import { Segments } from "../../components/ui/Segments";
import { useDevices } from "../../features/devices/useDevices";
import DeviceDetails from "./components/devices/DeviceDetails";
import DeviceMenu, { type DeviceMenuTarget } from "./components/devices/DeviceMenu";
import { accountDevices } from "../../features/devices/account/useAccountDevices";
import DeviceQueueView, { DeviceWithoutShelf } from "./components/devices/DeviceQueueView";
import { isAccountBook } from "../../features/devices/account/model";
import { onBookArrived } from "../../features/devices/account/useAccountDevices";
import DevicesHome from "./components/devices/DevicesHome";
import { useDeviceActions, type DeviceNamePlace } from "./hooks/useDeviceActions";
import { useDeviceTransfer } from "./hooks/useDeviceTransfer";
import { useBookDrag } from "./hooks/useBookDrag";
import { useLibraryClipboard } from "./hooks/useLibraryClipboard";
import { useBookOpening, usbLibraryApi } from "./hooks/useBookOpening";
import { useLibraryOverview } from "./hooks/useLibraryOverview";
import { useBookActions } from "./hooks/useBookActions";
import useBooks from "./useBooks";
import type { BookFacets } from "../../core/library/catalog";
import { LibraryFilterBar } from "../../features/library/catalog/LibraryFilters";
import NameDialog, { type NameRequest } from "../../features/library/catalog/NameDialog";
import { showMetadataChanged } from "../../features/library/catalog/undoToast";
import MetadataEditor from "../../features/library/metadata-editor/MetadataEditor";
import { useCatalog } from "../../features/library/catalog/useCatalog";
import ImportBookDialog from "../../components/ImportBookDialog";
import type { LibraryDevice } from "../../types/DeviceTypes";
import type { BookWithThumbnail, FolderInfo, LibrarySection, ReadingStatus } from "../../types/LibraryTypes";
import { findFolderTrail, getFolderChildren, getParentFolderPath, normalizeFolderPath } from "./utils";
import { useConversionQueue } from "../../contexts/ConversionQueueContext";
import { useTranslation } from "../../i18n";
import { useAppSettings } from "../../contexts/AppSettingsContext";
import { LibraryProvider, useLibraryContext } from "../../contexts/LibraryContext";
import { useFolderDragDrop } from "../../hooks/useFolderDragDrop";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useBetaFeature } from "../../features/feature-flags/betaFeatures";
import { useCoverEditing } from "../../features/library/cover/useCoverEditing";
import { buildLibraryQuery } from "../../features/library/application/libraryQuery";
import { buildDisplayBooks, getPathLeaf, type MergedBookCacheEntry } from "../../features/library/model/libraryView";
import { useFileDrop } from "./hooks/useFileDrop";
import { useFolderHistory } from "./hooks/useFolderHistory";
import { useLibraryShortcuts } from "./hooks/useLibraryShortcuts";
import type { ReadingLaunchState } from "../ReadingPage/ReadingPage";

/** Its device and format rows need this much. */
const MIN_KINDLE_PANEL = 360;

/** Where the devices are in the history of folders; followed by an id, it is one of them. */
const DEVICES_PLACE = "usb:";
const ALL_BOOKS_PAGE = 500;
const DOUBLE_CLICK_MS = 260;

function LibraryContent() {
  const { t } = useTranslation();
  const { prepareBooks } = useConversionQueue();
  const { settings } = useAppSettings();
  const osReducedMotion = useReducedMotion();
  const reduceMotion = Boolean(osReducedMotion || settings.reducedEffects);
  const {
    folderStructure,
    selectedFolder,
    libraryFolders,
    refreshFolders,
    selectFolder,
  } = useLibraryContext();
  const electronApiAvailable = !!window.api?.listBooks;
  const layout = useLibraryLayout();
  const { sidebarIsDrawer, rightPanelsAreDrawer, setShowSidebar } = layout;
  const closeSidebar = useCallback(() => setShowSidebar(false), [setShowSidebar]);

  // ── View and filters ─────────────────────────────────────────────────────
  const [viewMode, setViewMode] = useLocalStorage<LibraryViewMode>("library_viewMode", "grid");
  const [gridDensity, setGridDensity] = useLocalStorage<GridDensity>("library_gridDensity", "comfortable");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [sort, setSort] = useLocalStorage<SortOption>("library_sort", "recent_desc");
  const [fileTypeFilter, setFileTypeFilter] = useLocalStorage<FileTypeFilter[]>("library_fileTypes", []);
  /** As in every filter, none chosen means all of them. */
  const [visibleStatuses, setVisibleStatuses] = useLocalStorage<ReadingStatus[]>("library_statusFilter", []);
  const [storedSection, setActiveSection] = useLocalStorage<LibrarySection>("library_activeSection", "all");
  const usbSection = storedSection === "usb";
  const { devices, loaded: devicesLoaded, queueOf, sources } = useDevices();
  const [storedDevice, setStoredDevice] = useLocalStorage<string | null>("library_activeDevice", null);
  /** The open device; none is the folder with all of them. */
  const openedDevice = usbSection ? devices.find((item) => item.id === storedDevice) ?? null : null;
  const deviceId = usbSection && (openedDevice || !devicesLoaded) ? storedDevice : null;
  // Books of the library and of watched folders are listed together.
  const activeSection: LibrarySection = usbSection ? "usb" : "all";
  const catalog = useCatalog(electronApiAvailable, showMetadataChanged);
  const [facets, setFacets] = useLocalStorage<BookFacets>("library_facets", {});
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const driveEnabled = useBetaFeature("googleDrive");
  const loggedEnabled = useBetaFeature("loggedBooks");
  const [driveOpenState, setDriveOpen] = useState(false);
  const driveOpen = driveEnabled && driveOpenState;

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
      deviceId,
    }),
    [deviceId, facets, usbSection, activeSection, deferredSearch, fileTypeFilter, selectedFolder, settings.showSubfolderBooks, sort, visibleStatuses],
  );
  const { books, counts, hasMore, outdated, loading, loadingMore, handleSync, fetchNextPage, refreshBooks } = useBooks(bookQuery);
  const { folderBookCounts, recentBooks, refreshLibraryState } = useLibraryOverview({
    enabled: electronApiAvailable,
    refreshBooks,
    refreshFolders,
  });

  const mergedBookCacheRef = useRef(new Map<string, MergedBookCacheEntry>());
  const listedBooks = useMemo(() => {
    const result = buildDisplayBooks({
      section: activeSection,
      books,
      search: deferredSearch,
      fileTypes: fileTypeFilter,
      readingStatuses: visibleStatuses.length > 0 ? visibleStatuses : null,
      sort,
      previousCache: mergedBookCacheRef.current,
    });
    mergedBookCacheRef.current = result.cache;
    return result.books;
  }, [activeSection, books, deferredSearch, fileTypeFilter, visibleStatuses, sort]);
  const device = useDeviceShelf({ enabled: usbSection, books: listedBooks, hasMore, loadingMore, onLoadMore: fetchNextPage });
  const displayBooks = device.shown;
  const displayBooksRef = useRef<BookWithThumbnail[]>([]);
  displayBooksRef.current = displayBooks;

  const visibleFolders = useMemo(
    () => (usbSection ? [] : getFolderChildren(folderStructure, selectedFolder)),
    [usbSection, folderStructure, selectedFolder],
  );
  const unifiedLibraryView = settings.unifiedLibraryView && !usbSection;

  // ── Panels, selection, drag ──────────────────────────────────────────────
  const [readingPreviewOpen, setReadingPreviewOpen] = useState(false);
  const [readingPreviewTab, setReadingPreviewTab] = useState<ReadingLaunchState | null>(null);
  /** Files the Kindle panel is open for. */
  const [kindleFiles, setKindleFiles] = useState<BookWithThumbnail[]>([]);
  const kindlePanelOpen = kindleFiles.length > 0;
  const folderDragDrop = useFolderDragDrop();
  const { clearDrag } = folderDragDrop;

  const selection = useLibrarySelection({ displayBooksRef, onClear: clearDrag });
  const { selectedHashes, getSelectedFile, resetSelection, clearSelection } = selection;
  /** The selected files as they are now, when they are on screen. */
  const liveFiles = useMemo(() => new Map(displayBooks.flatMap(getBookFiles).map((file) => [file.fileHash, file])), [displayBooks]);
  const selectedFiles = useMemo(
    () => selection.selectedFiles.map((file) => liveFiles.get(file.fileHash) ?? file),
    [liveFiles, selection.selectedFiles],
  );
  /** The only book selected; none when there are more. */
  const selectedBook = useMemo(() => {
    const first = selectedFiles[0];
    if (!first || selectedFiles.some((file) => bookKeyOf(file) !== bookKeyOf(first))) return null;
    return displayBooks.find((book) => getBookFiles(book).some((file) => file.fileHash === first.fileHash)) ?? groupBooks(selectedFiles)[0]!;
  }, [displayBooks, selectedFiles]);
  const selectBook = selection.select;
  const renewSelection = selection.renew;
  const setSelectedBook = useCallback((book: BookWithThumbnail | null, preferred?: string) => {
    if (book) renewSelection(book, preferred);
    else resetSelection();
  }, [renewSelection, resetSelection]);

  // The panel is always there, as a column; on small windows it is a drawer, for one book at a time.
  const [showDetails, setShowDetails] = useLocalStorage("library_showDetails", true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const detailsOpen = rightPanelsAreDrawer ? drawerOpen : showDetails;
  const setDetailsOpen = rightPanelsAreDrawer ? setDrawerOpen : setShowDetails;
  const drawerTimerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(drawerTimerRef.current), []);
  const [backgroundMenu, setBackgroundMenu] = useState<{ x: number; y: number } | null>(null);
  const [bookMenu, setBookMenu] = useState<BookMenuTarget | null>(null);
  /** Books of a search shown below the results: hidden by the filters, or on a device. */
  const outsideBooksRef = useRef<BookWithThumbnail[]>([]);
  const setOutsideBooks = useCallback((books: BookWithThumbnail[]) => { outsideBooksRef.current = books; }, []);
  const findBook = useCallback((fileHash: string) => (
    [displayBooksRef.current, outsideBooksRef.current].flatMap((books) => books.find((book) => book.fileHash === fileHash) ?? [])[0]
  ), []);
  const bookDrag = useBookDrag({ folderDragDrop, findBook, selectedHashes, onSelect: selectBook });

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
    [...displayBooksRef.current, ...outsideBooksRef.current].flatMap(getBookFiles).find((candidate) => candidate.fileHash === fileHash)
  ), [books, getSelectedFile]);

  const refreshSelection = async () => {
    const away = selection.selectedFiles.filter((file) => !liveFiles.has(file.fileHash));
    if (away.length === 0 || usbSection) return;
    const files = await Promise.all(away.map((file) => window.api.getBookById(file.id)));
    selection.updateFiles(files.filter(Boolean) as BookWithThumbnail[]);
  };
  const actions = useBookActions({ findFile, refreshLibraryState, selectedBook, setSelectedBook, refreshSelection });
  const transfer = useDeviceTransfer({ devices, folders: libraryFolders, onDone: (moved) => {
    if (moved) clearSelection();
    void refreshLibraryState();
  } });
  const { bringToFolder } = transfer;
  const filesFor = (hashes: string[]) => hashes.flatMap((hash) => findFile(hash) ?? []);
  /** Books of the library move at once; the ones of a device are copied or moved from it. */
  const moveBooks = async (hashes: string[], folder: string | null): Promise<boolean> => {
    const here = hashes.filter((hash) => !isDeviceBook(hash));
    if (here.length < hashes.length) bringToFolder(filesFor(hashes.filter(isDeviceBook)), folder);
    if (here.length === 0) return false;
    return actions.moveBooks(here, folder);
  };
  const moveBook = async (hash: string, folder: string | null) => (isDeviceBook(hash) ? moveBooks([hash], folder) : actions.moveBook(hash, folder));
  const bringCopies = (hashes: string[], folder: string | null) => {
    const files = filesFor(hashes.filter(isDeviceBook));
    bringToFolder(files, folder, "copy");
    return files.length > 0;
  };

  const { openBookForReading, openInReader, openBook, openForLearning } = useBookOpening({
    onBookRelocated: refreshBooks,
  });

  const clipboard = useLibraryClipboard({ selectedHashes, selectedFolder, moveBooks, bringCopies, clearSelection, refreshLibraryState });

  const [loggedOpenState, setLoggedOpen] = useState(false);
  const [selectedLoggedId, setSelectedLoggedId] = useState<string | null>(null);
  const logged = useLoggedBookActions({
    enabled: loggedEnabled,
    onMerged: (file) => {
      setSelectedLoggedId(null);
      selectBook(file as unknown as BookWithThumbnail);
      void refreshLibraryState();
    },
    onDeleted: () => setSelectedLoggedId(null),
  });
  const loggedCount = logged.external.length + logged.linked.length;
  const loggedOpen = loggedEnabled && loggedOpenState;
  const selectedLogged = loggedOpen ? logged.external.find(({ book }) => book.id === selectedLoggedId) ?? null : null;

  /** Leaves Drive and closes everything tied to the books on screen. */
  const resetBookView = useCallback(() => {
    setDriveOpen(false);
    setLoggedOpen(false);
    setSelectedLoggedId(null);
    resetSelection();
    clearDrag();
    setKindleFiles([]);
    setBookMenu(null);
    setBackgroundMenu(null);
    setDrawerOpen(false);
  }, [clearDrag, resetSelection]);

  const handleFolderSelect = useCallback((folderPath: string | null) => {
    resetBookView();
    selectFolder(folderPath);
    setActiveSection("all");
    if (sidebarIsDrawer) setShowSidebar(false);
  }, [resetBookView, selectFolder, setActiveSection, setShowSidebar, sidebarIsDrawer]);

  const openDevice = useCallback((id: string | null) => {
    resetBookView();
    setSearch("");
    setStoredDevice(id);
    setActiveSection("usb");
    if (sidebarIsDrawer) setShowSidebar(false);
  }, [resetBookView, setActiveSection, setShowSidebar, setStoredDevice, sidebarIsDrawer]);
  const deviceActions = useDeviceActions((id) => { if (id === storedDevice) setStoredDevice(null); });
  const [deviceMenu, setDeviceMenu] = useState<DeviceMenuTarget | null>(null);
  const openDeviceMenu = (place: DeviceNamePlace) => (event: { preventDefault: () => void; clientX: number; clientY: number }, item: LibraryDevice) => {
    event.preventDefault();
    setDeviceMenu({ x: event.clientX, y: event.clientY, device: item, place });
  };
  /** The devices as folders, for the path over the books. */
  const deviceFolders = useMemo<FolderInfo[]>(() => {
    const folder = (name: string, path: string, subfolders: FolderInfo[]): FolderInfo => ({ name, path, fullPath: path, bookCount: 0, subfolders });
    return [folder(t("library:sections.devices"), DEVICES_PLACE, devices.map((item) => folder(item.name, DEVICES_PLACE + item.id, [])))];
  }, [devices, t]);

  const place = usbSection ? DEVICES_PLACE + (deviceId ?? "") : selectedFolder;
  const goTo = (next: string | null) => {
    if (next?.startsWith(DEVICES_PLACE)) openDevice(next.slice(DEVICES_PLACE.length) || null);
    else handleFolderSelect(next);
  };
  const history = useFolderHistory<string | null>(place, (next) => goTo(next));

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
  const selectedLogs = selectedBook ? logged.files.find((file) => file.fileHash === selectedBook.fileHash)?.logIds ?? selectedBook.logIds : undefined;
  const selectedTotals = sumTotals(logged.totals, selectedLogs);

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
    setDrawerOpen(false);
  }, [closeReadingPreview, openBookForReading, readingPreviewOpen, t]);

  const handleFolderDeleted = (folder: FolderInfo) => {
    const selected = normalizeFolderPath(selectedFolder);
    const deleted = normalizeFolderPath(folder.path);
    if (selected === deleted || selected.startsWith(`${deleted}/`)) handleFolderSelect(null);
  };

  const confirmSyncToLibrary = async (request: SyncRequest, targetFolder: string | undefined) => {
    for (const fileHash of request.fileHashes) await handleSync(fileHash, request.action, targetFolder);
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

  const openKindlePanel = (files: BookWithThumbnail[]) => {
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
      void accountDevices.look();
      return;
    }
    // The main process already surfaces open failures.
    void window.api.openLibraryFolder(selectedFolder).catch(() => undefined);
  };

  const hashesOf = (files: BookWithThumbnail[]) => files.map((file) => file.fileHash);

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
    showDetails: () => setDetailsOpen(true),
    bring: (files, folder) => bringToFolder(files, folder),
    addToLibrary: (files, action) => setSyncRequest({ fileHashes: hashesOf(files), action }),
    setStatus: (files, status) => void actions.setStatusForFiles(hashesOf(files), status),
    setRating: (files, rating) => void actions.setRatingForFiles(hashesOf(files), rating),
    editMetadata: setEditingBooks,
    coverActions: cover.actionsFor,
    restoreCovers: (files) => void actions.regenerateThumbnails(hashesOf(files)),
    convert: openConversion,
    sendToKindle: openKindlePanel,
    sendToDevice: (files, target) => void transfer.sendToDevice(files, target),
    move: (files, folder) => void moveBooks(hashesOf(files), folder).then((moved) => { if (moved) clearSelection(); }),
    moveToNewFolder: (files) => {
      filesForNewFolderRef.current = files;
      setCreateFolderParent(null);
    },
    copyFiles: (files) => clipboard.copyFiles(hashesOf(files)),
    showInFolder: (file) => void window.api.showBookInFolder(file.filePath),
    merge: setMergingFiles,
    separate: (files) => void actions.separateFiles(files).then(clearSelection),
    remove: setDeletingFiles,
  };

  // The right button opens the menu; with Ctrl or Shift held it selects, like the left one.
  const openBookMenu = (book: BookWithThumbnail, modifiers?: SelectionModifiers) => {
    if (!modifiers) return;
    if (modifiers.ctrlKey || modifiers.shiftKey) selection.select(book, modifiers);
    else setBookMenu({ x: modifiers.x ?? 0, y: modifiers.y ?? 0, book, files: selection.selectForMenu(book).map((file) => liveFiles.get(file.fileHash) ?? file) });
  };
  const openBookMenuRef = useRef(openBookMenu);
  openBookMenuRef.current = openBookMenu;
  // Cards keep the handler of their first render.
  const handleBookMenu = useCallback((book: BookWithThumbnail, modifiers?: SelectionModifiers) => openBookMenuRef.current(book, modifiers), []);

  /** Every book of the place on screen, and not only the ones already loaded. */
  const loadAllBooks = async (): Promise<BookWithThumbnail[]> => {
    if (!hasMore || usbSection) return displayBooks;
    const files: BookWithThumbnail[] = [];
    for (let more = true; more;) {
      const page = await window.api.listBooks({ ...bookQuery, limit: ALL_BOOKS_PAGE, offset: files.length });
      files.push(...page.items);
      more = page.hasMore && page.items.length > 0;
    }
    return buildDisplayBooks({ section: activeSection, books: files, search: deferredSearch, fileTypes: fileTypeFilter, readingStatuses: visibleStatuses.length > 0 ? visibleStatuses : null, sort, previousCache: new Map() }).books;
  };
  const booksOnScreen = !driveOpen && !loggedOpen;
  const selectAll = () => { if (booksOnScreen) void loadAllBooks().then(selection.selectAll); };
  const invertSelection = () => { if (booksOnScreen) void loadAllBooks().then(selection.invertSelection); };

  const boxBaseRef = useRef<ReadonlyMap<string, BookWithThumbnail>>(new Map());
  const handleBox = (touched: BookWithThumbnail[], started: boolean, add: boolean) => {
    if (started) boxBaseRef.current = add ? selection.selected : new Map();
    selection.selectBox(touched, boxBaseRef.current);
  };
  const handleSelect = useCallback((book: BookWithThumbnail, modifiers?: Partial<SelectionModifiers>) => {
    selectBook(book, modifiers);
    window.clearTimeout(drawerTimerRef.current);
    // The second click of a double one opens the book instead.
    if (rightPanelsAreDrawer && modifiers && !modifiers.ctrlKey && !modifiers.shiftKey && modifiers.x !== undefined) {
      drawerTimerRef.current = window.setTimeout(() => setDrawerOpen(true), DOUBLE_CLICK_MS);
    }
  }, [rightPanelsAreDrawer, selectBook]);
  const awayName = openedDevice?.link === "usb" && !openedDevice.connected ? openedDevice.name : null;
  const { matches } = device;
  const { bringToOpen } = transfer;
  /** A book of a phone: the one here, when there is one, or the file as soon as it comes. */
  const openFromAccount = useCallback((fileHash: string) => {
    const here = matches.get(fileHash);
    const file = findFile(fileHash);
    const place = devices.find((item) => fileHash.startsWith(`${item.id}:`));
    if (here) void openInReader(here.filePath, here.fileHash);
    else if (!place?.connected) toast(t("library:devices.openThere", { name: place?.name ?? "" }));
    else if (file) bringToOpen(file);
  }, [bringToOpen, devices, findFile, matches, openInReader, t]);
  useEffect(() => onBookArrived(({ place, filePath }) => { if (place?.open && filePath) void openInReader(filePath); }), [openInReader]);
  const handleOpen = useCallback((filePath: string, fileHash?: string) => {
    window.clearTimeout(drawerTimerRef.current);
    if (fileHash && isAccountBook(fileHash)) openFromAccount(fileHash);
    else if (awayName) toast(t("library:devices.plugToOpen", { name: awayName }));
    else void openInReader(filePath, fileHash);
  }, [awayName, openFromAccount, openInReader, t]);
  const zoom = (step: 1 | -1) => {
    const next = zoomView(viewMode, gridDensity, step);
    if (!next) return;
    setViewMode(next.mode);
    setGridDensity(next.density);
  };

  /** The books on screen are the last ones seen on a device that is not plugged in. */
  const away = awayName !== null;
  const accountDevice = openedDevice?.link === "account" ? openedDevice : null;
  const noShelf = accountDevice !== null && accountDevice.bookCount === null;
  // A device that stops showing its books takes the chosen one from the side panel too.
  useEffect(() => { if (noShelf) clearSelection(); }, [noShelf, clearSelection]);
  const indirect = (book: BookWithThumbnail) => away || isAccountBook(book.fileHash);
  const devicesHome = usbSection && !deviceId && !deferredSearch.trim();
  /** What is selected is on a device: only its data and cover can be changed there. */
  const onDevice = usbSection || selectedFiles.some((file) => isDeviceBook(file.fileHash));
  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearch = () => searchRef.current?.select();
  const goUp = usbSection ? () => goTo(deviceId ? DEVICES_PLACE : null)
    : selectedFolder ? () => handleFolderSelect(getParentFolderPath(folderStructure, selectedFolder)) : undefined;
  const editSelected = away || selectedFiles.length === 0 || !selectedFiles.every((file) => isEditableBook(file.fileHash)) ? undefined : () => setEditingBooks(selectedFiles);
  const toggleDetails = () => setDetailsOpen(!detailsOpen);
  useLibraryShortcuts({
    "ctrl+a": selectAll,
    escape: selectedFiles.length > 0 || clipboard.cutHashes.size > 0 ? () => { clearSelection(); clipboard.cancelCut(); } : undefined,
    f2: editSelected,
    "alt+enter": editSelected,
    delete: selectedFiles.length > 0 && !onDevice ? () => setDeletingFiles(selectedFiles) : undefined,
    backspace: goUp,
    "alt+arrowup": goUp,
    "alt+arrowleft": history.back,
    "alt+arrowright": history.forward,
    f5: () => void refreshLibraryState(),
    "ctrl+f": focusSearch,
    "ctrl+e": focusSearch,
    f3: focusSearch,
    "ctrl+shift+n": usbSection ? undefined : () => setCreateFolderParent(selectedFolder),
    "alt+p": toggleDetails,
  });

  const overview = useFolderOverview(selectedFolder, electronApiAvailable && !usbSection).data;
  const filterFacet = (facet: keyof BookFacets, value: string) => setFacets({ [facet]: [value] });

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

  const libraryIsEmpty = !usbSection && Object.keys(facets).length === 0 && selectedFolder === null && !deferredSearch.trim()
    && counts.synced + counts.unsynced === 0 && Object.keys(folderBookCounts).length === 0;
  const bookGridTopContent = (
    <>
      {accountDevice && !deferredSearch.trim() && <DeviceQueueView device={accountDevice} queue={queueOf(accountDevice.id)} sources={sources} />}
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
        reduceMotion={reduceMotion}
        onClose={closeSidebar}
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
          devices={{
            list: devices,
            selected: usbSection && !driveOpen && !loggedOpen ? deviceId : undefined,
            onSelect: openDevice,
            onDrop: (hashes, id) => void transfer.sendToDevice(filesFor(hashes), devices.find((item) => item.id === id)),
            onMenu: openDeviceMenu("sidebar"),
            renaming: deviceActions.renaming?.place === "sidebar" ? deviceActions.renaming.id : null,
            onStartRename: (id) => deviceActions.startRename(id, "sidebar"),
            onFinishRename: deviceActions.finishRename,
          }}
          driveSelected={driveOpen}
          onDriveSelect={driveEnabled ? openDrive : undefined}
          externalBookCount={loggedEnabled ? loggedCount : 0}
          externalSelected={loggedOpen}
          onExternalSelect={openLoggedBooks}
        />
      </LibrarySidebar>

      <div data-library-shell className={`flex h-full min-w-0 flex-1 gap-2 ${layout.showSidebar && !sidebarIsDrawer ? "ml-2" : ""}`}>
        <div className="lyceum-library-shell flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-sm border border-border bg-background">
          <LibraryToolbar
            search={!driveOpen ? { value: search, onChange: setSearch, inputRef: searchRef } : undefined}
            usb={usbSection}
            showSidebar={layout.showSidebar}
            onToggleSidebar={() => setShowSidebar(!layout.showSidebar)}
            details={driveOpen ? undefined : { open: detailsOpen, onToggle: toggleDetails }}
            onOpenFolder={openLibraryFolder}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            gridDensity={gridDensity}
            onGridDensityChange={setGridDensity}
            onFindDuplicates={() => setDuplicatesOpen(true)}
            onFindFolders={typeof window.api?.suggestSourceFolders === "function" ? () => setFindingFolders(true) : undefined}
            onSelectAll={selectAll}
            onInvertSelection={invertSelection}
            onSelectNone={selectedFiles.length > 0 ? clearSelection : undefined}
            regeneratingThumbnails={regeneratingAllThumbnails}
            onRegenerateThumbnails={regenerateAllThumbnails}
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
                search={deferredSearch}
                sort={sort}
                onSortChange={setSort}
                viewMode={viewMode}
                gridDensity={gridDensity}
                onZoomStep={zoom}
                selectedId={selectedLoggedId}
                selectedHash={selectedBook?.fileHash ?? null}
                onSelect={({ book }) => {
                  resetSelection();
                  if (rightPanelsAreDrawer) setDrawerOpen(true);
                  setSelectedLoggedId(book.id);
                }}
                onSelectFile={(file) => {
                  setSelectedLoggedId(null);
                  selectBook(file as unknown as BookWithThumbnail);
                  if (rightPanelsAreDrawer) setDrawerOpen(true);
                }}
                onOpenFile={(file) => void openInReader(file.filePath, file.fileHash)}
                onLeave={() => handleFolderSelect(null)}
              />
            ) : (
              <>
                <div className="mb-2 flex min-w-0 flex-shrink-0 items-center gap-3">
                  <div className="min-w-0 max-w-[55%] shrink-0">
                    <FolderPathBar folders={usbSection ? deviceFolders : folderStructure} selectedFolder={place} onFolderSelect={goTo} onBack={history.back} onForward={history.forward} />
                  </div>
                  {usbSection && !devicesHome && !noShelf && (
                    <Segments<DevicePlace>
                      value={device.place}
                      onChange={device.setPlace}
                      className="shrink-0 [&>button]:flex-auto"
                      label={t("library:sections.devices")}
                      items={[
                        { value: "all", label: t("common:fields.all") },
                        { value: "inside", label: t("library:usb.inLibrary") },
                        { value: "outside", label: t("library:usb.onlyDevice") },
                      ]}
                    />
                  )}
                  {!devicesHome && !noShelf && <LibraryFilterBar
                    sort={sort}
                    onSortChange={setSort}
                    fileType={fileTypeFilter}
                    onFileTypeChange={setFileTypeFilter}
                    statuses={usbSection ? undefined : { value: visibleStatuses, onChange: setVisibleStatuses }}
                    counts={usbSection ? undefined : overview}
                    facets={!usbSection && catalog.available ? { catalog, value: facets, onChange: setFacets, onAskName: setNameRequest } : undefined}
                  />}
                </div>

                {devicesHome ? (
                  devicesLoaded && <DevicesHome devices={devices} actions={deviceActions} onOpen={openDevice} onMenu={openDeviceMenu("page")} />
                ) : loading ? (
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
                    onOpen={handleOpen}
                    selectedHashes={selectedHashes}
                    cutHashes={clipboard.cutHashes}
                    ownedHashes={device.owned}
                    focus={selection.focus}
                    onSelect={handleSelect}
                    onFocusBook={selection.focusBook}
                    onSelectFile={selection.selectFile}
                    onSelectBox={handleBox}
                    onClearSelection={clearSelection}
                    onContextSelect={handleBookMenu}
                    onEmptyContext={(x, y) => setBackgroundMenu({ x, y })}
                    onZoomStep={zoom}
                    onDragStart={bookDrag.handleBookDragStart}
                    onDragMove={bookDrag.handleBookDragMove}
                    onDragEnd={bookDrag.handleBookDragEnd}
                    hasMore={hasMore}
                    loadingMore={loadingMore}
                    onLoadMore={fetchNextPage}
                    topContent={bookGridTopContent}
                    bottomContent={!usbSection && deferredSearch.trim() && !hasMore && !outdated ? (showBooks) => (
                      <OutsideFiltersSection search={deferredSearch} sort={sort} shown={displayBooks} showBooks={showBooks} onBooks={setOutsideBooks} />
                    ) : undefined}
                    emptyContent={noShelf ? <DeviceWithoutShelf device={accountDevice} /> : libraryIsEmpty ? <LibraryWelcome onAddFiles={() => setImportTarget(null)} onAdded={refreshLibraryState} /> : usbSection || Object.keys(facets).length > 0 || deferredSearch.trim() || fileTypeFilter.length > 0 ? undefined : (
                      <EmptyFolder
                        section={activeSection}
                        folderPath={selectedFolder}
                        folders={visibleFolders}
                        onFolderSelect={handleFolderSelect}
                        onShowAll={() => setVisibleStatuses([])}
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
                  />
                )}
              </>
            )}
          </main>
        </div>

        {/* Taken away at once, and not in an animation beside the panel that comes in its place. */}
        {!kindlePanelOpen && <LibraryDetailPane
          open={detailsOpen && !driveOpen && (!loggedOpen || Boolean(selectedBook ?? selectedLogged))}
          drawer={rightPanelsAreDrawer}
          width={layout.detailPanelWidth}
          reduceMotion={reduceMotion}
          onClose={() => setDetailsOpen(false)}
          onResizeStart={(event) => layout.startPaneResize("details", event)}
        >
          {selectedBook ? (
            <BookDetailPanel
              book={selectedBook}
              selectedHashes={selectedHashes}
              onToggleFile={(file) => selection.selectFile(selectedBook, file)}
              onClose={() => setDetailsOpen(false)}
              onOpenReader={(book = selectedBook) => (indirect(book) ? handleOpen(book.filePath, book.fileHash) : openBook(book))}
              onOpenPreview={(book = selectedBook) => (indirect(book) ? handleOpen(book.filePath, book.fileHash) : void handleOpenPreview(book))}
              onOpenLearning={onDevice ? undefined : (book = selectedBook) => openForLearning(book)}
              onConvert={openConversion}
              onSendToKindle={openKindlePanel}
              onDelete={actions.handleBookDeleted}
              onSeparate={actions.separateFiles}
              onRefresh={actions.refreshSelectedBook}
              onFilterFacet={catalog.available && !onDevice && booksOnScreen ? filterFacet : undefined}
              readOnly={onDevice}
              away={away}
              previewOpen={readingPreviewOpen}
              readingTotals={selectedTotals}
              libraryFile={usbSection ? device.matches.get(selectedBook.fileHash) : undefined}
              onShowLibraryFile={(file) => selectBook(file as unknown as BookWithThumbnail)}
              logIds={selectedTotals ? selectedLogs : undefined}
            />
          ) : selectedFiles.length > 0 ? (
            <SelectionDetails files={selectedFiles} actions={menuActions} readOnly={onDevice} busy={actions.busy} onPick={selectBook} onClose={() => setDetailsOpen(false)} />
          ) : selectedLogged ? (
            <LoggedBookPanel entry={selectedLogged} actions={logged} onClose={() => setSelectedLoggedId(null)} />
          ) : openedDevice ? (
            <DeviceDetails device={openedDevice} actions={deviceActions} onClose={() => setDetailsOpen(false)} />
          ) : usbSection ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-foreground-subtle">
              <MonitorSmartphone size={28} aria-hidden />
              <p className="text-sm text-foreground">{t("library:sections.devices")}</p>
            </div>
          ) : loggedOpen ? null : (
            <FolderDetails
              folderPath={selectedFolder}
              folderName={selectedFolder === null ? t("library:page.title") : findFolderTrail(folderStructure, selectedFolder).at(-1)?.name ?? getPathLeaf(selectedFolder)}
              subfolders={visibleFolders.length}
              onAddBooks={() => setImportTarget(selectedFolder)}
              onNewFolder={() => setCreateFolderParent(selectedFolder)}
              onOpenFolder={openLibraryFolder}
              onFilter={({ status, format }) => {
                if (status) setVisibleStatuses([status]);
                if (format) setFileTypeFilter([format]);
              }}
              onOpenBook={(fileHash) => {
                const latest = overview?.latest.find((book) => book.fileHash === fileHash);
                if (latest) void window.api.getBookById(latest.id).then((book) => { if (book) selectBook(book as BookWithThumbnail); });
              }}
              onClose={() => setDetailsOpen(false)}
            />
          )}
        </LibraryDetailPane>}

        <DrawerBackdrop
          open={readingPreviewOpen && !kindlePanelOpen && rightPanelsAreDrawer}
          label={t("library:page.closePreview")}
          reduceMotion={reduceMotion}
          onClose={closeReadingPreview}
        />
        {!kindlePanelOpen && <AnimatePresence initial={false}>
          {readingPreviewOpen && (
          <LibraryReadingPreviewPane
            width={layout.readingPreviewWidth}
            drawer={rightPanelsAreDrawer}
            incomingTab={readingPreviewTab}
            onIncomingTabConsumed={() => setReadingPreviewTab(null)}
            onClose={closeReadingPreview}
            onResizeStart={(event) => layout.startPaneResize("preview", event)}
          />
          )}
        </AnimatePresence>}

        {kindlePanelOpen && (
          <KindleSendPanel width={Math.max(MIN_KINDLE_PANEL, layout.detailPanelWidth)} files={kindleFiles} onClose={() => setKindleFiles([])} onSent={refreshLibraryState} />
        )}
      </div>

      <MetadataEditor
        open={editingBooks.length > 0}
        books={editingBooks}
        searchNow={searchCovers}
        onClose={() => { setEditingBooks([]); setSearchCovers(false); }}
        onSaved={(hashes) => {
          if (selectedBook) void actions.refreshSelectedBook(hashes.get(selectedBook.fileHash) ?? selectedBook.fileHash);
          else {
            clearSelection();
            void refreshLibraryState();
          }
        }}
      />
      <NameDialog request={nameRequest} onClose={() => setNameRequest(null)} />
      <CreateFolderDialog
        parentPath={createFolderParent}
        onClose={() => { setCreateFolderParent(undefined); filesForNewFolderRef.current = []; }}
        onCreated={(path) => { if (filesForNewFolderRef.current.length > 0) menuActions.move(filesForNewFolderRef.current, path); }}
      />
      {cover.dialog}
      {transfer.dialog}
      {bookMenu && (
        <BookContextMenu target={bookMenu} folders={libraryFolders} readOnly={usbSection || bookMenu.files.some((file) => isDeviceBook(file.fileHash))} away={away} devices={devices} busy={actions.busy} actions={menuActions} onClose={() => setBookMenu(null)} />
      )}
      {deviceMenu && <DeviceMenu target={deviceMenu} actions={deviceActions} onOpen={openDevice} onClose={() => setDeviceMenu(null)} />}
      {backgroundMenu && (
        <LibraryBackgroundMenu
          at={backgroundMenu}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          gridDensity={gridDensity}
          onGridDensityChange={setGridDensity}
          sort={sort}
          onSortChange={setSort}
          detailsOpen={detailsOpen}
          onToggleDetails={toggleDetails}
          onRefresh={() => void refreshLibraryState()}
          onPaste={clipboard.canPaste ? clipboard.paste : undefined}
          onSelectAll={selectAll}
          folder={usbSection ? undefined : { onNewFolder: () => setCreateFolderParent(selectedFolder), onAddBooks: () => setImportTarget(selectedFolder), onOpen: openLibraryFolder }}
          onClose={() => setBackgroundMenu(null)}
        />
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
      <JoinBooksDialog
        files={mergingFiles}
        onClose={() => setMergingFiles([])}
        onLibraryChanged={async () => { clearSelection(); await refreshLibraryState(); }}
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
