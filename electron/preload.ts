import electron from "electron";
import type { BookFileReplaced, SaveCopyRequest, SaveCopyResult } from "./services/save-copy-types";
import type { PrintBookRequest, PrintBookResult, PrinterChoice } from "./services/print-types";
import type { LibraryDevice } from "../src/types/DeviceTypes";
import type { LibraryOverview } from "../src/core/library/overview";
import type { FacetCounts, UntidyPage } from "../src/core/library/catalog";
import type { JoinRequest, JoinResult, LibraryBookRecord } from "../src/core/library/library-books";
import type { MetadataChange, MetadataSaveResult } from "./services/metadata-service";
import type { MetadataPreferences, MetadataPreferencesInput } from "./services/metadata-settings";
import type { BookMetadataSearchResponse, MetadataSearchField, MetadataSearchScope } from "../src/api/bookMetadataSearch";
import type { CoverCrop, CoverMode } from "../src/core/library/coverCrop";
import type {
  BookFormat,
  DocumentRecord,
  FolderChangedPayload,
  LibraryListQuery,
  LibrarySortOption,
  ReadingStatus,
} from "../src/types/LibraryTypes";
import type {
  CreateNoteInput,
  Note,
  NoteAnchorInput,
  NoteLink,
  NoteSourceInput,
  NotesSnapshot,
  UpdateNoteInput,
} from "../src/core/notes/model";
import type { KindleMarks } from "../src/features/kindle/kindleMarks";

type NotesResult<T> = { success: true; payload: T } | { success: false; error: string };
type PageReaderResult<T> = { success: true; data: T } | { success: false; error: string };
import type { PageLook, PageSpot, SetPages } from "../src/core/page-reader/look";
import type { LyceumConversionOptions } from "../src/lib/lyceum/schema/types";
import type { OutputPreviewRequest, OutputPreviewResult } from "./services/output-preview-types";
import type { ExerciseAnalysis, PdfToolThumbnail, ToolFileKind, ToolPickedFile, ToolRunRequest } from "./services/pdf-tools-types";
import type { KindleEmailPublicConfig, KindleEmailSaveInput } from "./services/kindle-email-types";
import type {
  DriveBackupCandidate,
  DriveBackupOptions,
  DriveBackupResult,
  DriveDownloadResult,
  DriveListing,
  DriveListOptions,
  DriveProgressPayload,
  DriveResult,
  DriveStatus,
} from "./services/google-drive-types";
import type { KindleSendErrorCode, KindleSendStage } from "../src/features/kindle/kindleSendPlan";

type KindleSendProgressPayload = { fileHash: string; progress: number; stage: KindleSendStage; detail?: string };
import type { BookCategory } from "../src/core/library/category";
import type { LanguageSummary, LibrarySummary } from "../src/types/StatsTypes";
import type { WebResolveResult, WebSaveResult } from "./handlers/web.handler";
import type { WebLiveCommand, WebLiveHostEvent } from "../src/features/reader-tabs/web/liveHostEvents";
import type { GoogleTranslation } from "../src/features/language-learning/googleTranslate";
import type {
  FormKnowledgeRecord,
  KnowledgeRecord,
  KnowledgeSnapshot,
  KnowledgeState,
  LearningAnnotation,
  LearningReadingState,
  LinguisticDocument,
  ReviewItem,
  ReviewLogEntry,
  KnowledgeBucket,
  KnowledgeMergeResult,
  LearningImportResult,
  LearningBackup,
} from "../src/core/language-learning/model";

const { ipcRenderer, contextBridge, webUtils } = electron;

function invoke<Result>(channel: string, ...args: unknown[]): Promise<Result> {
  return ipcRenderer.invoke(channel, ...args);
}

contextBridge.exposeInMainWorld("electronAPI", {
  getFilePath: () => {
    return new Promise((resolve) => {
      ipcRenderer.once("file-opened", (_, filePath) => resolve(filePath));
      ipcRenderer.send("open-file-dialog");
    });
  },
});

interface DocumentData {
  title: string;
  filePath: string;
  fileHash: string;
}

interface ReadingState {
  fileHash: string;
  state: {
    currentPage: number;
    currentZoom: number;
    currentScroll: number;
    annotations: string;
  };
}

interface MetadataUpdate {
  title?: string;
  author?: string;
  description?: string;
  isbn?: string;
  publisher?: string;
  publishDate?: string;
  language?: string;
  identifier?: string;
  asin?: string;
  subject?: string;
  series?: string;
  seriesIndex?: string;
  authorSort?: string;
  titleSort?: string;
  subtitle?: string;
  translator?: string;
  mainSubject?: string;
  mainSubjectLabel?: string;
}


const api = {
  openExternalFile: (filePath: string) => ipcRenderer.invoke("file:open-external", filePath),

  onFileOpened: (callback: (data: DocumentRecord & { fileType: "pdf" | "epub"; fileBuffer?: ArrayBuffer }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: DocumentRecord & { fileType: "pdf" | "epub"; fileBuffer?: ArrayBuffer }) => callback(data);
    ipcRenderer.on("file-opened", listener);
    return () => { ipcRenderer.removeListener("file-opened", listener); };
  },

  onReadingShortcut: (callback: (data: { key: string; shift?: boolean; alt?: boolean }) => void) => {
    const listener = (
      _: Electron.IpcRendererEvent,
      data: { key: string; shift?: boolean; alt?: boolean },
    ) => callback(data);
    ipcRenderer.on("reading-shortcut", listener);
    return () => { ipcRenderer.removeListener("reading-shortcut", listener); };
  },

  getHardwareProfile: (): Promise<{ cpus: number; memoryGb: number; gpuAccelerated: boolean }> =>
    ipcRenderer.invoke("performance:hardware"),
  setEconomyMode: (enabled: boolean) => ipcRenderer.invoke("performance:set-economy", enabled),
  zoomIn: () => ipcRenderer.invoke("zoom:in"),
  zoomOut: () => ipcRenderer.invoke("zoom:out"),
  zoomReset: () => ipcRenderer.invoke("zoom:reset"),
  getZoomFactor: () => ipcRenderer.invoke("zoom:get-factor"),
  setZoomFactor: (factor: number) => ipcRenderer.invoke("zoom:set-factor", factor),
  onZoomFactorChanged: (callback: (factor: number) => void) => {
    const listener = (_: Electron.IpcRendererEvent, factor: number) => callback(factor);
    ipcRenderer.on("zoom-factor-changed", listener);
    return () => { ipcRenderer.removeListener("zoom-factor-changed", listener); };
  },

  updatesGetStatus: () => ipcRenderer.invoke("updates:get-status"),
  updatesCheck: () => ipcRenderer.invoke("updates:check"),
  updatesDownload: () => ipcRenderer.invoke("updates:download"),
  updatesInstallNow: () => ipcRenderer.invoke("updates:install-now"),
  updatesRestart: () => ipcRenderer.invoke("updates:restart"),
  updatesGetLog: () => ipcRenderer.invoke("updates:get-log"),
  updatesSourcePick: (current?: string) => ipcRenderer.invoke("updates:source-pick", current),
  updatesSourceCheck: (folder: string) => ipcRenderer.invoke("updates:source-check", folder),
  updatesSourceRun: (folder: string) => ipcRenderer.invoke("updates:source-run", folder),
  updatesSourceCancel: () => ipcRenderer.invoke("updates:source-cancel"),
  /** Pieces of the installation log; null when it starts again. */
  onUpdatesOutput: (callback: (text: string | null) => void) => {
    const listener = (_: Electron.IpcRendererEvent, text: string | null) => callback(text);
    ipcRenderer.on("updates:output", listener);
    return () => { ipcRenderer.removeListener("updates:output", listener); };
  },
  onUpdatesStatusChanged: (callback: (state: unknown) => void) => {
    const listener = (_: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on("updates:status-changed", listener);
    return () => { ipcRenderer.removeListener("updates:status-changed", listener); };
  },

  openDefaultAppsSettings: () => ipcRenderer.invoke("settings:open-default-apps"),
  signInWithBrowser: (request: { provider: "google" | "github"; serverUrl: string; done: string; failed: string }) =>
    invoke<{ success: true; code: string; verifier: string } | { success: false; error: string }>("auth:browser-sign-in", request),
  cancelBrowserSignIn: () => invoke<void>("auth:cancel-browser-sign-in"),
  consumeAuthDeepLinkParams: () => ipcRenderer.invoke("auth:consume-deep-link-params"),
  onAuthDeepLink: (
    callback: (payload: { route: string; params: Record<string, string> }) => void,
  ) => {
    const listener = (
      _: Electron.IpcRendererEvent,
      payload: { route: string; params: Record<string, string> },
    ) => callback(payload);
    ipcRenderer.on("auth:deep-link", listener);
    return () => { ipcRenderer.removeListener("auth:deep-link", listener); };
  },

  addDocument: (data: DocumentData) => ipcRenderer.invoke("add-document", data),

  getDocuments: () => ipcRenderer.invoke("get-documents"),

  listBooks: (query: LibraryListQuery) => ipcRenderer.invoke("library:list-books", query),

  getFolderBookCounts: () =>
    ipcRenderer.invoke("library:get-folder-book-counts"),

  /** Totals of a folder, or of the whole library when it is null. */
  getLibraryOverview: (folderPath: string | null, includeSubfolders: boolean) =>
    invoke<LibraryOverview>("library:overview", folderPath, includeSubfolders),

  listDevices: () => invoke<LibraryDevice[]>("devices:list"),

  getThisDevice: () => invoke<{ name: string; platform: string; version: string }>("devices:this"),

  renameDevice: (id: string, name: string) => invoke<boolean>("devices:rename", id, name),

  /** Takes a device out of the list; its books stay on it. */
  forgetDevice: (id: string) => invoke<boolean>("devices:forget", id),

  listUsbBooks: (query: {
    deviceId?: string;
    search?: string;
    fileType?: string;
    sort?: LibrarySortOption;
    limit?: number;
    offset?: number;
  }) => ipcRenderer.invoke("usb:list-books", query),

  scanUsbBooks: () => ipcRenderer.invoke("usb:scan-books"),

  /** Copies or moves books of a device into a folder of the library. */
  bringUsbBooks: (fileHashes: string[], targetFolder: string | null, action: "move" | "copy") =>
    invoke<{ success: boolean; imported: string[]; kept: number; errors: string[] }>("usb:bring-books", fileHashes, targetFolder, action),

  openUsbBook: (filePath: string) => ipcRenderer.invoke("usb:open-book", filePath),

  listKindleDevices: () => ipcRenderer.invoke("kindle:list-devices"),

  sendBooksToKindle: (options: {
    deviceId?: string;
    books: Array<{
      fileHash: string;
      filePath: string;
      title: string;
      author?: string | null;
      fileType?: BookFormat | null;
      fileName?: string | null;
      publisher?: string | null;
      description?: string | null;
      publishDate?: string | null;
      language?: string | null;
      identifier?: string | null;
      asin?: string | null;
      subject?: string | null;
      series?: string | null;
      seriesIndex?: string | null;
      authorSort?: string | null;
      titleSort?: string | null;
      printPageCount?: number | null;
    }>;
    convertToAzw3?: boolean;
    preserveMetadata?: boolean;
    organizeByAuthor?: boolean;
    /** Moves instead of copying: the file goes to the bin after its copy is checked. */
    removeSource?: boolean;
    destination?: string;
    pageNumbers?: "auto" | "off" | "target-count" | "estimate";
    charsPerPage?: number;
    conversionOptions?: LyceumConversionOptions;
  }) => ipcRenderer.invoke("kindle:send-books", options),

  /** Sends one book (conversion queue): progress arrives on onConversionProgress(jobId). */
  sendBookToKindle: (input: {
    jobId?: string;
    deviceId?: string;
    book: { fileHash: string; filePath: string; title: string; author?: string | null; fileType?: BookFormat | null; [key: string]: unknown };
    convertToAzw3?: boolean;
    preserveMetadata?: boolean;
    organizeByAuthor?: boolean;
    destination?: string;
    pageNumbers?: "auto" | "off" | "target-count" | "estimate";
    conversionOptions?: LyceumConversionOptions;
  }) => ipcRenderer.invoke("kindle:send-book", input),

  /** Stops the running USB or e-mail batch after the current step. */
  estimateKindleSize: (fileHash: string, conversionOptions?: import("../src/lib/lyceum/schema/types").LyceumConversionOptions) =>
    invoke<number | null>("kindle:estimate-size", fileHash, conversionOptions),

  cancelKindleSend: () => invoke<boolean>("kindle:cancel-send"),

  /** Amazon's "Content & Devices" page (approved senders, @kindle.com address). */
  openKindlePersonalDocuments: () => invoke<boolean>("kindle:open-amazon-settings"),

  onKindleSendProgress: (callback: (payload: KindleSendProgressPayload) => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: KindleSendProgressPayload) => callback(payload);
    ipcRenderer.on("kindle:send-progress", listener);
    return () => { ipcRenderer.removeListener("kindle:send-progress", listener); };
  },

  getKindleEmailConfig: () =>
    invoke<KindleEmailPublicConfig>("kindle-email:get-config"),

  saveKindleEmailConfig: (input: KindleEmailSaveInput) =>
    invoke<{ success: boolean; config?: KindleEmailPublicConfig; error?: string; errorCode?: KindleSendErrorCode }>("kindle-email:save-config", input),

  connectKindleEmailGoogle: () =>
    invoke<{ success: boolean; config?: KindleEmailPublicConfig; error?: string }>("kindle-email:connect-google"),

  cancelKindleEmailGoogle: () =>
    invoke<boolean>("kindle-email:cancel-google"),

  disconnectKindleEmailGoogle: () =>
    invoke<KindleEmailPublicConfig>("kindle-email:disconnect-google"),

  verifyKindleEmail: () =>
    invoke<{ success: boolean; error?: string; errorCode?: KindleSendErrorCode; errorParams?: Record<string, string | number> }>("kindle-email:verify"),

  sendBooksToKindleEmail: (options: {
    books: Array<{
      fileHash: string;
      filePath: string;
      title: string;
      author?: string | null;
      fileType?: BookFormat | null;
      fileName?: string | null;
      publisher?: string | null;
      description?: string | null;
      publishDate?: string | null;
      language?: string | null;
      identifier?: string | null;
      asin?: string | null;
      subject?: string | null;
      series?: string | null;
      seriesIndex?: string | null;
      authorSort?: string | null;
      titleSort?: string | null;
    }>;
    preserveMetadata?: boolean;
    convertPdfToEpub?: boolean;
    compressImages?: boolean;
    conversionOptions?: Pick<LyceumConversionOptions, "engine">;
  }) =>
    invoke<{
      success: boolean;
      sent: number;
      failed: number;
      results: Array<{
        fileHash: string;
        title: string;
        success: boolean;
        status: "sent" | "converted" | "skipped" | "error";
        outputName?: string;
        bytes?: number;
        verified?: boolean;
        note?: string;
        error?: string;
        errorCode?: KindleSendErrorCode;
        errorParams?: Record<string, string | number>;
        outputFormat?: string;
      }>;
    }>("kindle-email:send-books", options),

  // Google Drive (library source + backup)
  getDriveStatus: () => invoke<DriveStatus>("drive:status"),
  connectDrive: () => invoke<DriveResult<{ status: DriveStatus; pickedIds: string[] }>>("drive:connect"),
  cancelConnectDrive: () => invoke<boolean>("drive:cancel-connect"),
  disconnectDrive: () => invoke<DriveStatus>("drive:disconnect"),
  listDrive: (options?: DriveListOptions) => invoke<DriveResult<{ listing: DriveListing }>>("drive:list", options),
  getDriveThumbnail: (fileId: string) => invoke<string | null>("drive:thumbnail", fileId),
  downloadFromDrive: (input: { fileIds?: string[]; folderId?: string; targetFolder?: string }) =>
    invoke<DriveResult<{ result: DriveDownloadResult }>>("drive:download", input),
  getDriveBackupCandidates: () => invoke<DriveResult<{ candidates: DriveBackupCandidate[] }>>("drive:backup-candidates"),
  backupToDrive: (options?: DriveBackupOptions) => invoke<DriveResult<{ result: DriveBackupResult }>>("drive:backup", options),
  cancelDriveTransfer: () => invoke<boolean>("drive:cancel-transfer"),
  onDriveProgress: (callback: (payload: DriveProgressPayload) => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: DriveProgressPayload) => callback(payload);
    ipcRenderer.on("drive:progress", listener);
    return () => { ipcRenderer.removeListener("drive:progress", listener); };
  },

  /** Absolute path of a File dropped from the OS file manager (File.path is gone in modern Electron). */
  // webUtils exists from Electron 29; the Windows Legacy build (Electron 22)
  // still exposes the path on the File object.
  getPathForFile: (file: File) =>
    webUtils?.getPathForFile ? webUtils.getPathForFile(file) : ((file as File & { path?: string }).path ?? ""),

  pickToolFiles: (kind: ToolFileKind) =>
    invoke<ToolPickedFile[]>("tools:pick-files", kind),

  describeToolFiles: (filePaths: string[]) =>
    invoke<ToolPickedFile[]>("tools:describe-files", filePaths),

  pickToolSavePath: (format: "pdf" | "cbz", suggestedName?: string, nearPath?: string) =>
    invoke<string | null>("tools:pick-save-path", format, suggestedName, nearPath),

  getToolImageThumbnail: (imagePath: string) =>
    invoke<{ success: boolean; dataUrl?: string; width?: number; height?: number; error?: string }>("tools:image-thumbnail", imagePath),

  getToolPdfInfo: (filePath: string) =>
    invoke<{ success: boolean; pageCount?: number; title?: string; fileSize?: number; error?: string }>("tools:pdf-info", filePath),

  prepareToolBuilderSource: (filePath: string, jobId?: string) =>
    invoke<{ success: boolean; pdfPath?: string; pageCount?: number; error?: string }>("tools:prepare-builder-source", filePath, jobId),

  getToolPdfThumbnails: (filePath: string, pages: number[]) =>
    invoke<{ success: boolean; thumbnails: PdfToolThumbnail[]; error?: string }>("tools:pdf-thumbnails", filePath, pages),

  analyzeToolPdfExercises: (filePath: string, jobId?: string) =>
    invoke<{ success: boolean; analysis?: ExerciseAnalysis; error?: string }>("tools:analyze-exercises", filePath, jobId),

  runTool: (request: ToolRunRequest, jobId?: string) =>
    invoke<{ success: boolean; outputPath?: string; fileSize?: number; pageCount?: number; error?: string }>("tools:run", request, jobId),

  showToolOutputInFolder: (filePath: string) =>
    invoke<boolean>("tools:show-in-folder", filePath),

  onToolProgress: (callback: (data: { jobId: string; progress: number; message?: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { jobId: string; progress: number; message?: string }) => callback(data);
    ipcRenderer.on("tools:progress", listener);
    return () => { ipcRenderer.removeListener("tools:progress", listener); };
  },

  saveReadingState: (payload: ReadingState) =>
    ipcRenderer.invoke("reading:save", payload),

  getReadingState: (fileHash: string) =>
    ipcRenderer.invoke("reading:get", fileHash),

  openPdf: () => ipcRenderer.invoke("dialog:open-pdf"),

  openEpub: () => ipcRenderer.invoke("dialog:open-epub"),

  openReadableFile: () => ipcRenderer.invoke("dialog:open-readable-file"),

  getTempPdfFile: (fileBuffer: ArrayBuffer, fileHash: string) =>
    ipcRenderer.invoke("temp:get-pdf-file", fileBuffer, fileHash),

  convertPdfToEpub: (fileHash: string) =>
    ipcRenderer.invoke("pdf:convert-to-epub", fileHash),

  convertEpubToPdf: (fileHash: string) =>
    ipcRenderer.invoke("epub:convert-to-pdf", fileHash),

  listConversionTargets: (fileHash: string) =>
    ipcRenderer.invoke("conversion:list-targets", fileHash),

  /** Does this build carry the new converter? */
  hasNextConverter: () => invoke<boolean>("conversion:has-next-engine"),
  nextConverterFormats: () => invoke<{ read: string[]; write: string[] } | null>("conversion:next-engine-formats"),

  // Books that are not PDFs, set in pages.
  hasPageReader: () => invoke<boolean>("page-reader:available"),
  /** The language of the interface, for the text the main process writes itself. */
  setAppLanguage: (language: string) => invoke<void>("app:set-language", language),
  enablePageReader: (enabled: boolean) => invoke<void>("page-reader:enable", enabled),
  /** `place` null: never opened as pages; it opens where the EPUB reader left it. */
  openPageBook: (fileHash: string, filePath: string | undefined, look: PageLook, place: string | null) =>
    invoke<PageReaderResult<SetPages | null>>("page-reader:open", fileHash, filePath, look, place),
  /** `shown`: address of the pages on screen, so older ones can be let go. */
  setPageLook: (fileHash: string, filePath: string | undefined, look: PageLook, place: string, shown: string) =>
    invoke<PageReaderResult<SetPages | null>>("page-reader:set", fileHash, filePath, look, place, shown),
  /** The place in the text of a height (points) of a 0-based page. */
  findPagePlace: (fileHash: string, page: number, top: number) =>
    invoke<PageReaderResult<string>>("page-reader:place", fileHash, page, top),
  /** Where places of the text are in the pages at `url`; null when those are gone. */
  findPageSpots: (fileHash: string, url: string, places: string[]) =>
    invoke<PageReaderResult<PageSpot[] | null>>("page-reader:spots", fileHash, url, places),
  /** The PDF behind the pages at `url`; null when it is gone. */
  getPlainPagesFile: (fileHash: string, filePath: string | undefined, look: PageLook) =>
    invoke<{ success: true; data: string } | { success: false; error: string }>("page-reader:plain-file", fileHash, filePath, look),
  getPagesFile: (fileHash: string, url: string) =>
    invoke<PageReaderResult<string | null>>("page-reader:file", fileHash, url),
  /** Progress, as a page of the printed book. */
  savePageProgress: (fileHash: string, page: number) =>
    invoke<PageReaderResult<true>>("page-reader:progress", fileHash, page),
  closePageBook: (fileHash: string) => invoke<void>("page-reader:close", fileHash),
  prepareUsualReader: (fileHash: string, filePath: string | undefined) =>
    invoke<PageReaderResult<true>>("page-reader:prepare-usual", fileHash, filePath),

  convertBook: (fileHash: string, targetFormat: BookFormat | "kepub", requestOptions?: { jobId?: string; conversionOptions?: LyceumConversionOptions; outputDirectory?: string; outputFileName?: string }) =>
    ipcRenderer.invoke("conversion:run", fileHash, targetFormat, requestOptions),

  convertBookFile: (filePath: string, targetFormat: BookFormat | "kepub", requestOptions?: { jobId?: string; conversionOptions?: LyceumConversionOptions; outputDirectory?: string; outputFileName?: string }) =>
    ipcRenderer.invoke("conversion:run-file", filePath, targetFormat, requestOptions),

  previewConversionOutput: (fileHash: string, request: OutputPreviewRequest) =>
    invoke<{ success: boolean; preview?: OutputPreviewResult; error?: string }>("conversion:output-preview", fileHash, request),

  previewConversionOutputFile: (filePath: string, request: OutputPreviewRequest) =>
    invoke<{ success: boolean; preview?: OutputPreviewResult; error?: string }>("conversion:output-preview-file", filePath, request),

  cancelConversion: (jobId: string) =>
    ipcRenderer.invoke("conversion:cancel", jobId),

  deleteConvertedOutput: (outputPath: string, outputHash: string) =>
    ipcRenderer.invoke("conversion:delete-output", outputPath, outputHash),

  onConversionProgress: (callback: (payload: { jobId: string; progress: number; message?: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: { jobId: string; progress: number; message?: string }) => callback(payload);
    ipcRenderer.on("conversion:progress", listener);
    return () => { ipcRenderer.removeListener("conversion:progress", listener); };
  },

  importPdf: (targetFolder: string | null, action?: "move" | "copy") =>
    ipcRenderer.invoke("dialog:import-pdf", targetFolder, action),

  importFiles: (paths: string[], targetFolder: string | null) =>
    ipcRenderer.invoke("library:import-files", paths, targetFolder) as Promise<{ success: boolean; imported?: string[]; errors: string[] }>,

  openImageDialog: () => ipcRenderer.invoke("dialog:open-image"),
  readImageDataUrl: (filePath: string) => ipcRenderer.invoke("read-image-data-url", filePath),
  selectFolder: () => ipcRenderer.invoke("dialog:select-folder"),

  getLastDocument: () => ipcRenderer.invoke("app:get-last-document"),

  reopenPdf: (filePath?: string, fileHash?: string, metadataOnly = false) =>
    ipcRenderer.invoke("pdf:reopen", filePath, fileHash, metadataOnly),
  openDocumentByHash: (fileHash: string, filePath?: string, metadataOnly = false) =>
    ipcRenderer.invoke("pdf:reopen", filePath, fileHash, metadataOnly),

  getThumbnail: (thumbnailPath: string) =>
    ipcRenderer.invoke("thumbnail:get", thumbnailPath),
  getThumbnails: (thumbnailPaths: string[]) =>
    ipcRenderer.invoke("thumbnail:get-many", thumbnailPaths),
  ensureThumbnails: (books: Array<{ fileHash: string; filePath: string; fileType?: BookFormat | null }>) =>
    ipcRenderer.invoke("thumbnail:ensure-many", books),
  regenerateAllThumbnails: () =>
    ipcRenderer.invoke("thumbnail:regenerate-all"),

  getLibraryPath: () => ipcRenderer.invoke("library:get-path"),

  scanLibrary: () => ipcRenderer.invoke("library:scan"),

  resyncLibrary: () => ipcRenderer.invoke("library:resync"),

  getDocumentsBySyncStatus: (synced: boolean) =>
    ipcRenderer.invoke("library:get-sync-status", synced),

  getCategories: () => ipcRenderer.invoke("library:get-categories"),

  syncDocument: (fileHash: string, action: "move" | "copy", category?: string) =>
    ipcRenderer.invoke("library:sync-document", fileHash, action, category),

  searchLocalBooks: (query: string) => ipcRenderer.invoke("library:search-local", query),

  windowMinimize: () => ipcRenderer.invoke("window:minimize"),

  windowMaximize: () => ipcRenderer.invoke("window:maximize"),

  windowClose: () => ipcRenderer.invoke("window:close"),

  windowIsMaximized: () => ipcRenderer.invoke("window:isMaximized"),

  windowSetFullScreen: (enabled: boolean) => invoke<boolean>("window:set-fullscreen", enabled),

  windowIsFullScreen: () => invoke<boolean>("window:is-fullscreen"),

  onFullScreenChanged: (callback: (fullScreen: boolean) => void) => {
    const listener = (_: Electron.IpcRendererEvent, fullScreen: boolean) => callback(fullScreen);
    ipcRenderer.on("window:fullscreen-changed", listener);
    return () => { ipcRenderer.removeListener("window:fullscreen-changed", listener); };
  },

  webResolve: (url: string) => invoke<WebResolveResult>("web:resolve", url),

  webRender: (url: string) => invoke<WebResolveResult>("web:render", url),

  webSaveArticle: (article: { title: string; byline?: string | null; url: string; contentHtml: string }) =>
    invoke<WebSaveResult>("web:save-article", article),

  webFetchImage: (url: string) => invoke<string | null>("web:fetch-image", url),

  webOpenExternal: (url: string) => invoke<boolean>("web:open-external", url),

  /** Live web pages (<webview>): commands to the page this window embeds. */
  webLiveCommand: (guestId: number, command: WebLiveCommand) => invoke<boolean>("web-live:command", guestId, command),

  onWebLiveEvent: (callback: (guestId: number, event: WebLiveHostEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, guestId: number, event: WebLiveHostEvent) => callback(guestId, event);
    ipcRenderer.on("web-live:event", listener);
    return () => { ipcRenderer.removeListener("web-live:event", listener); };
  },

  toggleFavorite: (fileHash: string) =>
    ipcRenderer.invoke("book:toggle-favorite", fileHash),

  updateRating: (fileHash: string, rating: number) =>
    ipcRenderer.invoke("book:update-rating", fileHash, rating),

  updateNotes: (fileHash: string, notes: string) =>
    ipcRenderer.invoke("book:update-notes", fileHash, notes),

  updateReadingStatus: (fileHash: string, status: ReadingStatus) =>
    ipcRenderer.invoke("book:update-reading-status", fileHash, status),

  getNotePageThumbnail: (sourceKey: string, page: number) =>
    ipcRenderer.invoke("notes:page-thumbnail", sourceKey, page) as Promise<{ success: boolean; payload?: string; error?: string }>,

  notes: {
    snapshot: () => ipcRenderer.invoke("notes:snapshot") as Promise<NotesResult<NotesSnapshot>>,
    create: (input: CreateNoteInput) => ipcRenderer.invoke("notes:create", input) as Promise<NotesResult<Note>>,
    importKindle: () => ipcRenderer.invoke("notes:import-kindle") as Promise<NotesResult<(KindleMarks & { added: number }) | null>>,
    update: (id: string, input: UpdateNoteInput) => ipcRenderer.invoke("notes:update", id, input) as Promise<NotesResult<Note>>,
    remove: (id: string) => ipcRenderer.invoke("notes:remove", id) as Promise<NotesResult<boolean>>,
    restore: (id: string) => ipcRenderer.invoke("notes:restore", id) as Promise<NotesResult<Note | null>>,
    addAnchor: (noteId: string, anchor: NoteAnchorInput, source?: NoteSourceInput | null) =>
      ipcRenderer.invoke("notes:add-anchor", noteId, anchor, source ?? null) as Promise<NotesResult<Note>>,
    removeAnchor: (anchorId: string) => ipcRenderer.invoke("notes:remove-anchor", anchorId) as Promise<NotesResult<Note | null>>,
    link: (noteAId: string, noteBId: string) => ipcRenderer.invoke("notes:link", noteAId, noteBId) as Promise<NotesResult<NoteLink>>,
    unlink: (noteAId: string, noteBId: string) => ipcRenderer.invoke("notes:unlink", noteAId, noteBId) as Promise<NotesResult<boolean>>,
    exportMarkdown: (name: string, content: string) =>
      ipcRenderer.invoke("notes:export-markdown", name, content) as Promise<NotesResult<string | null>>,
    onChanged: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on("notes:changed", listener);
      return () => { ipcRenderer.removeListener("notes:changed", listener); };
    },
  },

  searchBookMetadata: (source: MetadataSearchScope, query: string, field: MetadataSearchField, limit?: number) =>
    invoke<BookMetadataSearchResponse & { success: boolean; error?: string }>("book:search-metadata", source, query, field, limit),

  /** ISBN printed in the first or last pages of the book. */
  findIsbn: (fileHash: string) => invoke<string | null>("book:find-isbn", fileHash),

  /** `defer`: the book is on screen; its file is written once it is closed. */
  updateMetadata: (fileHash: string, metadata: MetadataUpdate, defer = false) =>
    ipcRenderer.invoke("book:update-metadata", fileHash, metadata, defer),

  saveMetadata: (changes: MetadataChange[]) => invoke<MetadataSaveResult>("metadata:save-many", changes),
  undoMetadata: (batchId: string) => invoke<MetadataSaveResult>("metadata:undo", batchId),
  onMetadataProgress: (callback: (progress: { done: number; total: number }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, progress: { done: number; total: number }) => callback(progress);
    ipcRenderer.on("metadata:progress", listener);
    return () => { ipcRenderer.removeListener("metadata:progress", listener); };
  },
  getMetadataSettings: () => invoke<MetadataPreferences>("metadata:settings"),
  saveMetadataSettings: (input: MetadataPreferencesInput) => invoke<MetadataPreferences>("metadata:save-settings", input),
  showMetadataBackups: () => invoke<void>("metadata:show-backups"),
  /** Books on screen in one reader of this window: their files are not touched meanwhile. */
  setOpenBooks: (reader: string, fileHashes: string[]) => ipcRenderer.send("metadata:open-books", reader, fileHashes),

  catalog: {
    facets: () => invoke<FacetCounts>("catalog:facets"),
    authorSpellings: () => invoke<Array<Array<{ name: string; count: number }>>>("catalog:author-spellings"),
    mergeAuthors: (from: string[], to: string) => invoke<MetadataSaveResult>("catalog:merge-authors", from, to),
    /** `to` null removes the tag. Tags below it follow. */
    renameTag: (from: string, to: string | null) => invoke<MetadataSaveResult>("catalog:rename-tag", from, to),
    untidy: (limit: number, offset: number) => invoke<UntidyPage>("catalog:untidy", limit, offset),
  },

  updateTitle: (fileHash: string, newTitle: string) =>
    ipcRenderer.invoke("book:update-title", fileHash, newTitle),

  renameBook: (fileHash: string, newTitle: string, newAuthor: string) =>
    ipcRenderer.invoke("book:rename", fileHash, newTitle, newAuthor),

  renameBookFile: (fileHash: string, name: string) =>
    invoke<{ success: true; filePath: string } | { success: false; error: string }>("book:rename-file", fileHash, name),

  startBookFileDrag: (fileHashes: string[], dragImageDataUrl?: string) =>
    ipcRenderer.invoke("book:start-native-drag", fileHashes, dragImageDataUrl),

  copyBookFiles: (fileHashes: string[]) =>
    ipcRenderer.invoke("book:copy-files", fileHashes),

  deleteBook: (fileHash: string, deleteFile?: boolean) =>
    ipcRenderer.invoke("book:delete", fileHash, deleteFile),

  getBookById: (id: number) =>
    ipcRenderer.invoke("book:get-by-id", id),

  getFavorites: () =>
    ipcRenderer.invoke("book:get-favorites"),

  processPendingBooks: () =>
    ipcRenderer.invoke("book:process-pending"),

  regenerateThumbnail: (fileHash: string, scope?: "book" | "file") =>
    ipcRenderer.invoke("book:regenerate-thumbnail", fileHash, scope),

  /** Width over height of the page a cover goes on. */
  getCoverFrame: (fileHash: string) => invoke<number>("book:cover-frame", fileHash),

  /** The cover the file itself has, as a file at its full size; null when it has none. */
  /** A book of the e-reader plugged in, as it is now. */
  getUsbBook: (fileHash: string) => invoke<DocumentRecord | null>("usb:get-book", fileHash),
  getOwnCover: (fileHash: string) => invoke<string | null>("book:own-cover", fileHash),

  /** A cover of the web, as a file. */
  getWebCover: (imageUrl: string) => invoke<string | null>("book:web-cover", imageUrl),

  setThumbnail: (fileHash: string, imagePath: string, mode: CoverMode, crop?: CoverCrop, scope?: "book" | "file") =>
    ipcRenderer.invoke("pdf:set-thumbnail", fileHash, imagePath, mode, crop, scope),

  setThumbnailFromUrl: (fileHash: string, imageUrl: string, mode: CoverMode, scope?: "book" | "file") =>
    ipcRenderer.invoke("book:set-thumbnail-from-url", fileHash, imageUrl, mode, scope),

  /** Null when no folder was chosen. */
  pickCopyFolder: (near?: string) => invoke<string | null>("save-copy:pick-folder", near),
  recentCopyFolders: () => invoke<string[]>("save-copy:folders"),
  saveBookCopy: (request: SaveCopyRequest) => invoke<SaveCopyResult>("save-copy:run", request),
  listPrinters: () => invoke<PrinterChoice[]>("print:printers"),
  previewPrintPage: (filePath: string, page: number) => invoke<string | null>("print:preview", filePath, page),
  printBook: (request: PrintBookRequest) => invoke<PrintBookResult>("print:book", request),
  showSavedCopy: (filePath: string) => invoke<void>("save-copy:show", filePath),

  /** The readings of a logged book of the account count for the book of this file. */
  linkReadingLog: (fileHash: string, logId: string) => invoke<{ success: boolean }>("book:link-log", fileHash, logId),
  /** Every file of a book. */
  getFilesOfBook: (libraryBookId: string) => invoke<DocumentRecord[]>("book:get-files", libraryBookId),
  /** The files whose readings are in a logged book of the account. */
  getDocumentsByLog: (logId: string) => invoke<DocumentRecord[]>("book:get-by-log", logId),
  getLibraryBook: (fileHash: string) => invoke<LibraryBookRecord | null>("book:get-library-book", fileHash),
  joinBooks: (groups: JoinRequest[]) => invoke<JoinResult>("book:join", groups),
  /** Each file becomes a book of its own again. */
  separateFiles: (fileHashes: string[]) => invoke<{ undoId: string | null; count: number }>("book:separate", fileHashes),
  /** Takes back a join or a separation; false when the books changed since. */
  undoJoin: (undoId: string) => invoke<boolean>("book:undo-join", undoId),
  /** Pairs of files, by id, that are not the same book. */
  getDistinctFiles: () => invoke<Array<[number, number]>>("book:distinct-pairs"),
  setDistinctFiles: (groups: string[][], distinct = true) => invoke<void>("book:set-distinct", groups, distinct),

  getDocumentByTitle: (title: string) =>
    ipcRenderer.invoke("book:get-by-title", title),

  /** The folder of the library, or one inside it or linked to it. */
  openLibraryFolder: (folderPath?: string | null) =>
    ipcRenderer.invoke("library:open-folder", folderPath ?? null),

  showBookInFolder: (filePath: string) =>
    ipcRenderer.invoke("book:show-in-folder", filePath),

  onBookFileReplaced: (callback: (change: BookFileReplaced) => void) => {
    const listener = (_: Electron.IpcRendererEvent, change: BookFileReplaced) => callback(change);
    ipcRenderer.on("book:file-replaced", listener);
    return () => { ipcRenderer.removeListener("book:file-replaced", listener); };
  },

  onCoverChanged: (callback: (thumbnailPath: string) => void) => {
    const listener = (_: Electron.IpcRendererEvent, thumbnailPath: string) => callback(thumbnailPath);
    ipcRenderer.on("cover:changed", listener);
    return () => { ipcRenderer.removeListener("cover:changed", listener); };
  },

  onLibraryUpdated: (callback: () => void) => {
    ipcRenderer.on("library:updated", callback);
    return () => { ipcRenderer.removeListener("library:updated", callback); };
  },

  onLibraryNotification: (callback: (notification: { type: "success" | "error" | "warning"; message: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, notification: { type: "success" | "error" | "warning"; message: string }) => callback(notification);
    ipcRenderer.on("library:notification", listener);
    return () => { ipcRenderer.removeListener("library:notification", listener); };
  },

  onUsbDevicesUpdated: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("usb:devices-updated", listener);
    return () => { ipcRenderer.removeListener("usb:devices-updated", listener); };
  },

  categoryCreate: (name: string, color?: string) =>
    invoke<BookCategory | null>("category:create", name, color),

  categoryUpdate: (id: number, name: string, color: string) =>
    invoke<boolean>("category:update", id, name, color),

  categoryDelete: (id: number) =>
    invoke<boolean>("category:delete", id),

  categoryGetAll: () =>
    invoke<BookCategory[]>("category:get-all"),

  categoryGetById: (id: number) =>
    invoke<BookCategory | null>("category:get-by-id", id),

  categoryGetForDocument: (documentId: number) =>
    invoke<BookCategory[]>("category:get-for-document", documentId),

  categoryGetForDocumentByHash: (fileHash: string) =>
    invoke<BookCategory[]>("category:get-for-document-by-hash", fileHash),

  categorySetForDocument: (documentId: number, categoryIds: number[]) =>
    invoke<boolean>("category:set-for-document", documentId, categoryIds),

  categoryAddToDocument: (documentId: number, categoryId: number) =>
    invoke<boolean>("category:add-to-document", documentId, categoryId),

  categoryRemoveFromDocument: (documentId: number, categoryId: number) =>
    invoke<boolean>("category:remove-from-document", documentId, categoryId),

  categoryGetColors: () =>
    invoke<string[]>("category:get-colors"),

  categoryImportFromFolders: () =>
    invoke<{ imported: number }>("category:import-from-folders"),

  getFolderStructure: (rootPath?: string | null) =>
    ipcRenderer.invoke("library:get-folder-structure", rootPath),

  getFolderStructureCached: (rootPath?: string | null) =>
    ipcRenderer.invoke("library:get-folder-structure-cached", rootPath),

  getFolderChildren: (parentPath?: string | null) =>
    ipcRenderer.invoke("library:get-folder-children", parentPath ?? null),

  getFolderStats: (folderPath?: string | null) =>
    ipcRenderer.invoke("library:get-folder-stats", folderPath ?? null),

  folderExists: (folderPath?: string | null) =>
    ipcRenderer.invoke("library:folder-exists", folderPath ?? null),

  onFolderChanged: (callback: (payload: FolderChangedPayload) => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: FolderChangedPayload) => callback(payload);
    ipcRenderer.on("folder:changed", listener);
    return () => { ipcRenderer.removeListener("folder:changed", listener); };
  },

  getLibraryRoots: () =>
    ipcRenderer.invoke("library:get-library-roots"),

  getAllFolders: () =>
    ipcRenderer.invoke("library:get-all-folders"),

  getBooksInFolder: (folderPath: string | null) =>
    ipcRenderer.invoke("library:get-books-in-folder", folderPath),

   createFolder: (folderName: string, parentPath: string | null = null) =>
     ipcRenderer.invoke("library:create-folder", folderName, parentPath),

  renameFolder: (oldPath: string, newName: string) =>
    ipcRenderer.invoke("library:rename-folder", oldPath, newName),

  deleteFolder: (folderPath: string, force = false) =>
    ipcRenderer.invoke("library:delete-folder", folderPath, force),

  moveFolder: (sourcePath: string, targetPath: string | null) =>
    ipcRenderer.invoke("library:move-folder", sourcePath, targetPath),

  moveBook: (fileHash: string, targetFolderPath: string | null) =>
    ipcRenderer.invoke("library:move-book", fileHash, targetFolderPath),

  copyBooks: (fileHashes: string[], targetFolderPath: string | null) =>
    ipcRenderer.invoke("library:copy-books", fileHashes, targetFolderPath),

  getWatchFolders: () =>
    ipcRenderer.invoke("library:get-watch-folders"),

  addWatchFolder: (folderPath: string, label?: string) =>
    ipcRenderer.invoke("library:add-watch-folder", folderPath, label),

  removeWatchFolder: (id: number) =>
    ipcRenderer.invoke("library:remove-watch-folder", id),

  addSourceFolder: (folderPath: string, label?: string) =>
    ipcRenderer.invoke("library:add-source-folder", folderPath, label),

  deleteFolders: (folderPaths: string[]) =>
    ipcRenderer.invoke("library:delete-folders", folderPaths) as Promise<{
      success: boolean;
      error?: string;
      deleted: number;
      failed: number;
      errors: string[];
    }>,

  suggestSourceFolders: () =>
    ipcRenderer.invoke("library:suggest-source-folders") as Promise<
      | {
          success: true;
          suggestions: Array<{ path: string; bookCount: number; ebookCount: number; pdfCount: number; recommended: boolean }>;
          scannedDirectories: number;
          truncated: boolean;
        }
      | { success: false; error: string }
    >,

  removeSourceFolder: (id: number) =>
    ipcRenderer.invoke("library:remove-source-folder", id),

  resyncSourceFolder: (id: number) =>
    ipcRenderer.invoke("library:resync-source-folder", id),

  getWatchFolderBooks: (folderPath: string) =>
    ipcRenderer.invoke("library:get-watch-folder-books", folderPath),

  getWatchFolderBookCount: (folderPath: string) =>
    ipcRenderer.invoke("library:get-watch-folder-book-count", folderPath),

  backupInit: (supabaseUrl: string, supabaseAnonKey: string) =>
    ipcRenderer.invoke("backup:init", supabaseUrl, supabaseAnonKey),

  backupSetSession: (accessToken: string, refreshToken: string) =>
    ipcRenderer.invoke("backup:set-session", accessToken, refreshToken),

  backupClearSession: () =>
    ipcRenderer.invoke("backup:clear-session"),

  backupAllDocuments: () =>
    ipcRenderer.invoke("backup:all-documents"),

  backupAllCategories: () =>
    ipcRenderer.invoke("backup:all-categories"),

  extractVocabulary: (fileHash: string) =>
    ipcRenderer.invoke("book:extract-vocabulary", fileHash),

  getVocabularyStats: (fileHash: string) =>
    ipcRenderer.invoke("book:get-vocabulary-stats", fileHash),

  getWordCount: (fileHash: string, word: string) =>
    ipcRenderer.invoke("book:get-word-count", fileHash, word),

  deleteVocabulary: (fileHash: string) =>
    ipcRenderer.invoke("book:delete-vocabulary", fileHash),

openInNewWindow: (data: {
    fileHash: string;
    fileName: string;
    fileType: "pdf" | "epub" | "lyceum";
    filePath?: string;
    libraryDocumentId?: string;
    pdfRenderer?: "pdfjs";
    source?: "library" | "local";
  }) =>
    ipcRenderer.invoke("window:open-new", data),

  dictionaryGetIndex: () => ipcRenderer.invoke("dictionary:get-index"),

  dictionaryFetchIndex: () => ipcRenderer.invoke("dictionary:fetch-index"),

  dictionaryDownload: (dictId: string) => ipcRenderer.invoke("dictionary:download", dictId),

  dictionaryDelete: (dictId: string) => ipcRenderer.invoke("dictionary:delete", dictId),

  dictionaryLookup: (word: string, dictId?: string) =>
    ipcRenderer.invoke("dictionary:lookup", word, dictId),

  dictionaryGetInfo: (dictId: string) => ipcRenderer.invoke("dictionary:get-info", dictId),

  dictionaryPackLookup: (word: string, lang: string, target: string, lemmaHint?: string | null) =>
    ipcRenderer.invoke("dictionary:pack-lookup", word, lang, target, lemmaHint ?? null),

  languageLearningOpen: (input: { filePath: string; fileHash: string; language?: string; force?: boolean }) =>
    invoke<
      | { success: true; document: LinguisticDocument; packageRoot: string; language: string; metadataLanguage: string | null; detectedLanguage?: string | null; reused: boolean }
      | { success: false; error: string }
    >("language-learning:open", input),

  onLanguageLearningProgress: (callback: (data: { fileHash: string; progress: number; stage: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { fileHash: string; progress: number; stage: string }) => callback(data);
    ipcRenderer.on("language-learning:progress", listener);
    return () => { ipcRenderer.removeListener("language-learning:progress", listener); };
  },

  languageLearningTranslateOnline: (text: string, source: string, target: string) =>
    invoke<{ success: true; translation: string } | { success: false; error: string }>("language-learning:translate-online", text, source, target),

  languageLearningTranslateGoogle: (text: string, source: string, target: string, uiLanguage?: string) =>
    invoke<{ success: true; result: GoogleTranslation } | { success: false; error: string }>("language-learning:translate-google", text, source, target, uiLanguage),

  languageLearningLoadKnowledge: (userId: string, language: string) =>
    invoke<KnowledgeSnapshot>("language-learning:load-knowledge", userId, language),

  languageLearningSetLemmaState: (userId: string, record: { language: string; key: string; state: KnowledgeState; label: string; translation?: string | null; note?: string | null }) =>
    invoke<KnowledgeRecord>("language-learning:set-lemma-state", userId, record),

  languageLearningSetLemmaStates: (userId: string, records: Array<{ language: string; key: string; state: KnowledgeState; label: string }>) =>
    invoke<number>("language-learning:set-lemma-states", userId, records),

  languageLearningKnowledgeBuckets: (userIds: string[]) =>
    invoke<KnowledgeBucket[]>("language-learning:knowledge-buckets", userIds),

  languageLearningMergeKnowledge: (userId: string, fromUserId: string, fromLanguage: string, toLanguage: string) =>
    invoke<KnowledgeMergeResult>("language-learning:merge-knowledge", userId, fromUserId, fromLanguage, toLanguage),

  languageLearningExportBackup: (userId: string) =>
    invoke<{ success: true; path: string } | { success: false; error: string }>("language-learning:export-backup", userId),

  deviceSyncReadBook: (fileHash: string) =>
    invoke<{ success: true; fileName: string; bytes: Uint8Array } | { success: false; error: string }>("device-sync:read-book", fileHash),

  /** To the bin, after another device of the account has it. */
  trashSentBook: (fileHash: string) => invoke<boolean>("device-sync:trash-book", fileHash),

  deviceSyncSaveBook: (fileName: string, bytes: Uint8Array) =>
    invoke<{ success: true; duplicate: boolean; fileName?: string; title?: string } | { success: false; error: string }>("device-sync:save-book", fileName, bytes),

  languageLearningExportData: (userId: string) =>
    invoke<LearningBackup>("language-learning:export-data", userId),

  languageLearningImportData: (userId: string, backup: LearningBackup) =>
    invoke<LearningImportResult>("language-learning:import-data", userId, backup),

  languageLearningImportBackup: (userId: string) =>
    invoke<({ success: true } & LearningImportResult) | { success: false; error: string }>("language-learning:import-backup", userId),

  reportRendererError: (input: { message: string; stack?: string | null; componentStack?: string | null; source?: string | null; route?: string | null }) =>
    ipcRenderer.invoke("diagnostics:report-renderer-error", input),
  openLogs: () => ipcRenderer.invoke("diagnostics:open-logs") as Promise<{ success: boolean; error?: string }>,
  languageLearningBackupStatus: (userId: string) =>
    ipcRenderer.invoke("language-learning:backup-status", userId),
  languageLearningChooseBackupMirror: (userId: string) =>
    ipcRenderer.invoke("language-learning:choose-backup-mirror", userId),
  languageLearningClearBackupMirror: (userId: string) =>
    ipcRenderer.invoke("language-learning:clear-backup-mirror", userId),

  languageLearningOpenBackupsFolder: (userId: string) =>
    invoke<{ success: boolean; error?: string }>("language-learning:open-backups-folder", userId),

  statsLibrarySummary: () => invoke<LibrarySummary>("stats:library-summary"),
  statsLanguageSummary: (userId: string) => invoke<LanguageSummary>("stats:language-summary", userId),

  languageLearningSetFormState: (userId: string, record: { language: string; key: string; form: string; state: KnowledgeState }) =>
    invoke<FormKnowledgeRecord>("language-learning:set-form-state", userId, record),

  languageLearningClearFormState: (userId: string, language: string, key: string, form: string) =>
    invoke<void>("language-learning:clear-form-state", userId, language, key, form),

  languageLearningRecordLookup: (userId: string, language: string, key: string, label: string) =>
    invoke<void>("language-learning:record-lookup", userId, language, key, label),

  languageLearningSetTranslation: (userId: string, language: string, key: string, label: string, translation: string | null) =>
    invoke<void>("language-learning:set-translation", userId, language, key, label, translation),

  languageLearningListReviewItems: (userId: string, language?: string) =>
    invoke<ReviewItem[]>("language-learning:list-review-items", userId, language),

  languageLearningUpsertReviewItem: (userId: string, item: ReviewItem) =>
    invoke<void>("language-learning:upsert-review-item", userId, item),

  languageLearningUpsertReviewItems: (userId: string, items: ReviewItem[]) =>
    invoke<number>("language-learning:upsert-review-items", userId, items),

  languageLearningDeleteReviewItem: (userId: string, id: string) =>
    invoke<void>("language-learning:delete-review-item", userId, id),

  languageLearningLogReview: (userId: string, entry: ReviewLogEntry) =>
    invoke<void>("language-learning:log-review", userId, entry),

  languageLearningListReviewLog: (userId: string, itemId?: string) =>
    invoke<ReviewLogEntry[]>("language-learning:list-review-log", userId, itemId),

  languageLearningListAnnotations: (userId: string, documentId?: string) =>
    invoke<LearningAnnotation[]>("language-learning:list-annotations", userId, documentId),

  languageLearningSaveAnnotation: (userId: string, annotation: LearningAnnotation) =>
    invoke<void>("language-learning:save-annotation", userId, annotation),

  languageLearningDeleteAnnotation: (userId: string, id: string) =>
    invoke<void>("language-learning:delete-annotation", userId, id),

  languageLearningGetReadingState: (userId: string, documentId: string) =>
    invoke<LearningReadingState | null>("language-learning:get-reading-state", userId, documentId),

  languageLearningSaveReadingState: (userId: string, state: LearningReadingState) =>
    invoke<void>("language-learning:save-reading-state", userId, state),

  onDictionaryDownloadProgress: (callback: (data: { dictId: string; progress: number }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { dictId: string; progress: number }) => callback(data);
    ipcRenderer.on("dictionary:download-progress", listener);
    return () => { ipcRenderer.removeListener("dictionary:download-progress", listener); };
  },
};

/**
 * The renderer contract is derived from the actual bridge implementation.
 * Keep this as the single source of truth instead of maintaining a parallel
 * handwritten Window.api declaration.
 */
export type LyceumApi = typeof api;

contextBridge.exposeInMainWorld("api", api);
