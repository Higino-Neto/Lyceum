import { Tip } from "../../../../components/ui/Tip";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  FilePlus2,
  BookOpen,
  Check,
  ChevronRight,
  CircleCheck,
  CloudUpload,
  Download,
  ExternalLink,
  Folder,
  FolderDown,
  HardDriveDownload,
  LoaderCircle,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  FolderOpen,
} from "lucide-react";
import toast from "react-hot-toast";
import DriveBackupDialog, { type DriveBackupRequest } from "./DriveBackupDialog";
import { useTranslation } from "../../../../i18n";
import { formatFileSize, formatShortDate } from "../../utils";

type Api = typeof window.api;
type DriveStatus = Awaited<ReturnType<Api["getDriveStatus"]>>;
type DriveListing = NonNullable<Awaited<ReturnType<Api["listDrive"]>>["listing"]>;
type DriveBookEntry = DriveListing["books"][number];
type DriveProgressPayload = Parameters<Parameters<Api["onDriveProgress"]>[0]>[0];

type DriveApi = Pick<
  typeof window.api,
  | "getDriveStatus"
  | "connectDrive"
  | "cancelConnectDrive"
  | "disconnectDrive"
  | "listDrive"
  | "getDriveThumbnail"
  | "downloadFromDrive"
  | "getDriveBackupCandidates"
  | "backupToDrive"
  | "cancelDriveTransfer"
  | "onDriveProgress"
  | "webOpenExternal"
>;

function driveApi(): DriveApi | null {
  return window.api?.getDriveStatus ? window.api : null;
}

/** Thumbnails already fetched this session (data URLs; null = Drive has none). */
const thumbnailCache = new Map<string, string | null>();

/**
 * Google Drive as a library source: browse the books already in Drive with
 * their metadata and covers, download them into the library, and back the
 * whole library up to a "Lyceum" folder in Drive.
 */
export default function DriveLibraryView({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const api = driveApi();
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [listing, setListing] = useState<DriveListing | null>(null);
  const [folderId, setFolderId] = useState<string>("root");
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DriveBookEntry | null>(null);
  const [progress, setProgress] = useState<DriveProgressPayload | null>(null);
  const [busy, setBusy] = useState<"download" | "backup" | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!api) return;
    void api.getDriveStatus().then(setStatus);
    return api.onDriveProgress(setProgress);
  }, [api]);

  const load = useCallback(async (nextFolderId: string, search: string) => {
    if (!api) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api.listDrive(search ? { query: search } : { folderId: nextFolderId });
      if (response.success && response.listing) {
        setListing(response.listing);
      } else {
        if (response.code === "auth-expired" || response.code === "not-connected") {
          setStatus(await api.getDriveStatus());
        }
        setError(response.code === "auth-expired" ? t("library:drive.errors.authExpired") : response.error);
      }
    } finally {
      setLoading(false);
    }
  }, [api, t]);

  useEffect(() => {
    if (status?.connected) void load(folderId, activeQuery);
  }, [status?.connected, folderId, activeQuery, load]);

  /** Google's consent screen and file picker; the books picked there are downloaded right away. */
  const connect = async () => {
    if (!api || connecting) return;
    setConnecting(true);
    setNotice(null);
    let pickedIds: string[] = [];
    try {
      const wasConnected = Boolean(status?.connected);
      const response = await api.connectDrive();
      if (response.success && response.status) {
        setStatus(response.status);
        pickedIds = response.pickedIds ?? [];
        if (pickedIds.length === 0 && !wasConnected) toast.success(t("library:drive.toasts.connected"));
      } else if (response.code !== "canceled") {
        toast.error(response.error || t("library:drive.errors.connectFailed"));
      }
    } finally {
      setConnecting(false);
    }
    if (pickedIds.length > 0) {
      setSelected(null);
      setActiveQuery("");
      setQuery("");
      setFolderId("root");
      await runDownload({ fileIds: pickedIds });
      void load("root", "");
    }
  };

  const disconnect = async () => {
    if (!api) return;
    setStatus(await api.disconnectDrive());
    setListing(null);
    setSelected(null);
    setFolderId("root");
    toast.success(t("library:drive.toasts.disconnected"));
  };

  const openFolder = (id: string) => {
    setSelected(null);
    setActiveQuery("");
    setQuery("");
    setFolderId(id);
  };

  const runDownload = async (input: { fileIds?: string[]; folderId?: string }) => {
    if (!api || busy) return;
    setBusy("download");
    setProgress(null);
    setNotice(null);
    try {
      const response = await api.downloadFromDrive(input);
      if (!response.success || !response.result) {
        if (response.code !== "canceled") toast.error(response.error || t("library:drive.errors.downloadFailed"));
        else toast(t("library:drive.toasts.canceled"));
        return;
      }
      const { downloaded, skipped, failed, errors } = response.result;
      setNotice({ kind: "download", done: downloaded, skipped, failed, errors });
      if (input.fileIds) setDownloadedIds((current) => new Set([...current, ...input.fileIds!]));
      if (downloaded > 0) void load(folderId, activeQuery);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const runBackup = async (request: DriveBackupRequest) => {
    if (!api || busy) return;
    setBackupOpen(false);
    setBusy("backup");
    setProgress(null);
    setNotice(null);
    try {
      const response = await api.backupToDrive(request);
      if (!response.success || !response.result) {
        if (response.code !== "canceled") toast.error(response.error || t("library:drive.errors.backupFailed"));
        else toast(t("library:drive.toasts.canceled"));
        return;
      }
      const { uploaded, skipped, failed, errors, folderId: backupFolderId, folderLink } = response.result;
      setNotice({ kind: "backup", done: uploaded, skipped, failed, errors, folderId: backupFolderId, folderLink });
      if (!activeQuery && folderId === "root") void load("root", "");
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const books = useMemo(
    () => (listing?.books ?? []).map((book) => (downloadedIds.has(book.id) ? { ...book, inLibrary: true } : book)),
    [listing, downloadedIds],
  );

  if (!api) {
    return <Centered><p className="text-sm text-foreground-subtle">{t("library:drive.desktopOnly")}</p></Centered>;
  }

  if (!status) {
    return <Centered><LoaderCircle size={18} className="animate-spin text-foreground-subtle" /></Centered>;
  }

  if (!status.connected) {
    return (
      <Centered>
        <div className="w-full max-w-md rounded-sm border border-border bg-surface p-6">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-sm bg-primary-muted text-primary">
              <HardDriveDownload size={20} />
            </span>
            <div>
              <h2 className="text-base font-semibold">{t("library:drive.connectTitle")}</h2>
              <p className="text-xs text-foreground-subtle">{t("library:drive.connectSubtitle")}</p>
            </div>
          </div>
          {/* What connecting gives, as three icons; the sentence for each lives in its tip. */}
          <ul className="mb-5 flex items-center justify-center gap-3">
            {([["browse", FolderOpen], ["download", Download], ["backup", CloudUpload]] as const).map(([key, Icon]) => (
              <li key={key}>
                <Tip content={t(`library:drive.benefits.${key}`)}>
                  <span tabIndex={0} aria-label={t(`library:drive.benefits.${key}`)} className="grid h-11 w-11 place-items-center rounded-md bg-surface-muted text-foreground-muted outline-none focus-visible:ring-1 focus-visible:ring-focus-ring">
                    <Icon size={18} />
                  </span>
                </Tip>
              </li>
            ))}
          </ul>
          {status.available ? (
            connecting ? (
              <div className="flex items-center justify-between gap-3 rounded-sm bg-surface-muted px-3 py-2 text-sm">
                <span className="flex items-center gap-2 text-foreground-muted">
                  <LoaderCircle size={15} className="animate-spin" />
                  {t("library:drive.waitingBrowser")}
                </span>
                <button
                  type="button"
                  onClick={() => void api.cancelConnectDrive()}
                  className="cursor-pointer text-xs text-foreground-subtle hover:text-foreground"
                >
                  {t("common:actions.cancel")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void connect()}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-sm bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                {t("library:drive.connect")}
              </button>
            )
          ) : (
            <p className="rounded-sm bg-surface-muted px-3 py-2 text-xs text-foreground-subtle">{t("library:drive.unavailable")}</p>
          )}
          <div className="mt-4 flex justify-center">
            <Tip content={t("library:drive.privacy")}>
              <span tabIndex={0} aria-label={t("library:drive.privacy")} className="grid h-7 w-7 place-items-center rounded-full text-foreground-subtle outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-focus-ring">
                <ShieldCheck size={15} />
              </span>
            </Tip>
          </div>
        </div>
      </Centered>
    );
  }

  const inFolder = !activeQuery && folderId !== "root";
  const parentId = listing && listing.path.length > 1 ? listing.path[listing.path.length - 2].id : "root";

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {inFolder && (
            <IconButton title={t("library:drive.back")} onClick={() => openFolder(parentId)}>
              <ArrowLeft size={15} />
            </IconButton>
          )}
          <nav className="flex min-w-0 flex-1 items-center gap-1 text-sm">
            <button
              type="button"
              onClick={() => openFolder("root")}
              className={`cursor-pointer truncate rounded-sm px-1.5 py-0.5 hover:bg-surface-muted ${
                folderId === "root" && !activeQuery ? "font-medium text-foreground" : "text-foreground-subtle"
              }`}
            >
              {t("library:drive.myDrive")}
            </button>
            {activeQuery ? (
              <>
                <ChevronRight size={13} className="flex-shrink-0 text-foreground-subtle" />
                <span className="truncate font-medium">{t("library:drive.searchResults", { query: activeQuery })}</span>
              </>
            ) : (
              listing?.path.map((crumb, index) => (
                <span key={crumb.id} className="flex min-w-0 items-center gap-1">
                  <ChevronRight size={13} className="flex-shrink-0 text-foreground-subtle" />
                  <button
                    type="button"
                    onClick={() => openFolder(crumb.id)}
                    className={`cursor-pointer truncate rounded-sm px-1.5 py-0.5 hover:bg-surface-muted ${
                      index === listing.path.length - 1 ? "font-medium text-foreground" : "text-foreground-subtle"
                    }`}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))
            )}
          </nav>

          <form
            className="flex h-8 items-center gap-1.5 rounded-sm border border-border bg-surface px-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSelected(null);
              setActiveQuery(query.trim());
            }}
          >
            <Search size={13} className="text-foreground-subtle" />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (!event.target.value) setActiveQuery("");
              }}
              placeholder={t("library:drive.searchPlaceholder")}
              className="w-36 bg-transparent text-xs outline-none placeholder:text-foreground-subtle sm:w-48"
            />
          </form>

          <IconButton title={t("library:drive.refresh")} onClick={() => void load(folderId, activeQuery)} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </IconButton>
          {inFolder && (
            <ActionButton
              onClick={() => void runDownload({ folderId })}
              disabled={Boolean(busy)}
              icon={<FolderDown size={14} />}
              label={t("library:drive.downloadFolder")}
            />
          )}
          <ActionButton
            onClick={() => void connect()}
            disabled={Boolean(busy) || connecting}
            icon={connecting ? <LoaderCircle size={14} className="animate-spin" /> : <FilePlus2 size={14} />}
            label={t("library:drive.pick")}
          />
          <ActionButton
            onClick={() => setBackupOpen(true)}
            disabled={Boolean(busy)}
            icon={<CloudUpload size={14} />}
            label={t("library:drive.backup")}
            primary
          />
          <AccountMenu email={status.email} onDisconnect={() => void disconnect()} onClose={onClose} />
        </div>

        {connecting && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-sm border border-border bg-surface px-3 py-2 text-xs">
            <span className="flex min-w-0 items-center gap-2 text-foreground-muted">
              <LoaderCircle size={13} className="flex-shrink-0 animate-spin" />
              <span className="truncate">{t("library:drive.waitingPicker")}</span>
            </span>
            <button type="button" onClick={() => void api.cancelConnectDrive()} className="flex-shrink-0 cursor-pointer text-foreground-subtle hover:text-foreground">
              {t("common:actions.cancel")}
            </button>
          </div>
        )}

        {notice && !busy && (
          <NoticeBar
            notice={notice}
            onDismiss={() => setNotice(null)}
            onShowLibrary={onClose}
            onOpenBackupFolder={notice.folderId ? () => { setNotice(null); openFolder(notice.folderId!); } : undefined}
            onOpenInDrive={notice.folderLink ? () => void api.webOpenExternal(notice.folderLink!) : undefined}
          />
        )}

        {busy && (
          <TransferBar
            busy={busy}
            progress={progress}
            onCancel={() => void api.cancelDriveTransfer()}
          />
        )}

        {error ? (
          <Centered>
            <div className="max-w-sm text-center text-sm">
              <p className="mb-3 text-destructive">{error}</p>
              {status.connected ? (
                <button type="button" onClick={() => void load(folderId, activeQuery)} className="cursor-pointer text-xs text-primary underline">
                  {t("library:drive.retry")}
                </button>
              ) : null}
            </div>
          </Centered>
        ) : loading && !listing ? (
          <Centered><LoaderCircle size={18} className="animate-spin text-foreground-subtle" /></Centered>
        ) : listing && listing.folders.length === 0 && books.length === 0 ? (
          <Centered>
            {activeQuery || inFolder ? (
              <p className="text-sm text-foreground-subtle">{t(activeQuery ? "library:drive.noResults" : "library:drive.emptyFolder")}</p>
            ) : (
              <button
                type="button"
                onClick={() => void connect()}
                disabled={connecting}
                className="flex cursor-pointer items-center gap-2 rounded-sm bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
              >
                {connecting ? <LoaderCircle size={15} className="animate-spin" /> : <FilePlus2 size={15} />}
                {t("library:drive.pick")}
              </button>
            )}
          </Centered>
        ) : (
          <div className={`min-h-0 flex-1 overflow-y-auto pr-1 ${loading ? "opacity-60" : ""}`}>
            {listing && listing.folders.length > 0 && (
              <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
                {listing.folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => openFolder(folder.id)}
                    className="flex cursor-pointer items-center gap-2 rounded-sm border border-border bg-surface px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                  >
                    <Folder size={16} className="flex-shrink-0 text-foreground-subtle" />
                    <span className="truncate">{folder.name}</span>
                  </button>
                ))}
              </div>
            )}
            {books.length > 0 && (
              <>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-foreground-subtle">
                  {t("library:drive.bookCount", { count: books.length })}
                </p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-4 pb-4">
                  {books.map((book) => (
                    <DriveBookCard
                      key={book.id}
                      book={book}
                      selected={selected?.id === book.id}
                      onSelect={() => setSelected(book)}
                      onDownload={() => void runDownload({ fileIds: [book.id] })}
                      downloadDisabled={Boolean(busy)}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {selected && (
        <DriveBookDetails
          book={books.find((book) => book.id === selected.id) ?? selected}
          onClose={() => setSelected(null)}
          onDownload={() => void runDownload({ fileIds: [selected.id] })}
          onOpenInDrive={selected.webViewLink ? () => void api.webOpenExternal(selected.webViewLink!) : undefined}
          downloadDisabled={Boolean(busy)}
        />
      )}

      <DriveBackupDialog open={backupOpen} onCancel={() => setBackupOpen(false)} onConfirm={(request) => void runBackup(request)} />
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center p-4">{children}</div>;
}

function IconButton({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border border-border bg-surface text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function ActionButton({ onClick, disabled, icon, label, primary }: { onClick: () => void; disabled?: boolean; icon: ReactNode; label: string; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-sm px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${
        primary
          ? "bg-primary text-primary-foreground hover:bg-primary-hover"
          : "border border-border bg-surface text-foreground hover:bg-surface-muted"
      }`}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function AccountMenu({ email, onDisconnect, onClose }: { email?: string; onDisconnect: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={email}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm bg-primary-muted text-xs font-semibold uppercase text-primary hover:opacity-90"
      >
        {(email || "G").charAt(0)}
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-30 w-64 overflow-hidden rounded-sm border border-border bg-overlay py-1 shadow-lg">
          <div className="border-b border-border px-3 py-2">
            <p className="text-[11px] text-foreground-subtle">{t("library:drive.connectedAs")}</p>
            <p className="truncate text-xs text-foreground">{email || "Google"}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onClose();
            }}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs hover:bg-surface-muted"
          >
            <BookOpen size={13} className="text-foreground-subtle" />
            {t("library:drive.backToLibrary")}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onDisconnect();
            }}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-destructive hover:bg-surface-muted"
          >
            <LogOut size={13} />
            {t("library:drive.disconnect")}
          </button>
        </div>
      )}
    </div>
  );
}

function TransferBar({ busy, progress, onCancel }: { busy: "download" | "backup"; progress: DriveProgressPayload | null; onCancel: () => void }) {
  const { t } = useTranslation();
  const fileFraction = progress?.bytesTotal && progress.bytesDone ? Math.min(1, progress.bytesDone / progress.bytesTotal) : 0;
  const percent = progress && progress.total > 0 ? Math.round(((progress.done + fileFraction) / progress.total) * 100) : 0;
  return (
    <div className="mb-3 rounded-sm border border-border bg-surface px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
        <span className="flex min-w-0 items-center gap-2 text-foreground-muted">
          <LoaderCircle size={13} className="flex-shrink-0 animate-spin" />
          <span className="truncate">
            {progress
              ? t(busy === "backup" ? "library:drive.progress.backup" : "library:drive.progress.download", {
                done: Math.min(progress.done + 1, progress.total),
                total: progress.total,
                name: progress.current || "",
              })
              : t("library:drive.progress.preparing")}
          </span>
        </span>
        <span className="flex flex-shrink-0 items-center gap-3">
          {progress && progress.total > 0 && <span className="tabular-nums text-foreground-subtle">{percent}%</span>}
          <button type="button" onClick={onCancel} className="cursor-pointer text-foreground-subtle hover:text-foreground">
            {t("common:actions.cancel")}
          </button>
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-surface-muted">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

interface Notice {
  kind: "download" | "backup";
  /** Downloaded or uploaded. */
  done: number;
  skipped: number;
  failed: number;
  errors: string[];
  folderId?: string;
  folderLink?: string;
}

/** Result of the last transfer; stays until dismissed so the reader knows what happened. */
function NoticeBar({
  notice,
  onDismiss,
  onShowLibrary,
  onOpenBackupFolder,
  onOpenInDrive,
}: {
  notice: Notice;
  onDismiss: () => void;
  onShowLibrary: () => void;
  onOpenBackupFolder?: () => void;
  onOpenInDrive?: () => void;
}) {
  const { t } = useTranslation();
  const [showErrors, setShowErrors] = useState(false);
  const download = notice.kind === "download";
  const parts = [
    notice.done > 0 || (notice.skipped === 0 && notice.failed === 0)
      ? t(download ? "library:drive.notice.downloaded" : "library:drive.notice.uploaded", { count: notice.done })
      : null,
    notice.skipped > 0 ? t(download ? "library:drive.notice.alreadyInLibrary" : "library:drive.notice.alreadyInDrive", { count: notice.skipped }) : null,
    notice.failed > 0 ? t("library:drive.notice.failed", { count: notice.failed }) : null,
  ].filter(Boolean);
  const link = "cursor-pointer whitespace-nowrap text-xs font-medium text-primary hover:underline";
  return (
    <div className={`mb-3 rounded-sm border px-3 py-2 ${notice.failed > 0 ? "border-destructive/40 bg-destructive/5" : "border-primary/40 bg-primary-muted"}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <CircleCheck size={15} className={`flex-shrink-0 ${notice.failed > 0 ? "text-destructive" : "text-primary"}`} />
          <span>{parts.join(" · ")}</span>
        </span>
        {notice.failed > 0 && (
          <button type="button" className={link} onClick={() => setShowErrors((value) => !value)}>
            {t("library:drive.notice.details")}
          </button>
        )}
        {download && (notice.done > 0 || notice.skipped > 0) && (
          <button type="button" className={link} onClick={onShowLibrary}>{t("library:drive.notice.showLibrary")}</button>
        )}
        {!download && onOpenBackupFolder && (
          <button type="button" className={link} onClick={onOpenBackupFolder}>{t("library:drive.notice.showBackup")}</button>
        )}
        {!download && onOpenInDrive && (
          <button type="button" className={link} onClick={onOpenInDrive}>{t("library:drive.openInDrive")}</button>
        )}
        <button type="button" onClick={onDismiss} aria-label={t("common:actions.close")} className="cursor-pointer rounded-sm p-0.5 text-foreground-subtle hover:text-foreground">
          <X size={13} />
        </button>
      </div>
      {showErrors && (
        <ul className="mt-2 max-h-32 overflow-y-auto text-[11px] text-foreground-muted">
          {notice.errors.map((error) => <li key={error} className="truncate" title={error}>{error}</li>)}
        </ul>
      )}
    </div>
  );
}

function useDriveThumbnail(book: DriveBookEntry, element: React.RefObject<HTMLElement | null>) {
  const [src, setSrc] = useState<string | null>(() => thumbnailCache.get(book.id) ?? null);
  useEffect(() => {
    if (!book.hasThumbnail || thumbnailCache.has(book.id)) return;
    const target = element.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    let canceled = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void window.api.getDriveThumbnail(book.id).then((url) => {
        thumbnailCache.set(book.id, url);
        if (!canceled) setSrc(url);
      });
    }, { rootMargin: "200px" });
    observer.observe(target);
    return () => {
      canceled = true;
      observer.disconnect();
    };
  }, [book.id, book.hasThumbnail, element]);
  return src;
}

function Cover({ book, className = "" }: { book: DriveBookEntry; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const src = useDriveThumbnail(book, ref);
  return (
    <div ref={ref} className={`relative aspect-[2/3] overflow-hidden rounded-sm border border-border bg-surface-muted ${className}`}>
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="flex h-full flex-col justify-between p-3">
          <span className="line-clamp-5 text-xs font-medium leading-4 text-foreground-muted">{book.title}</span>
          <span className="self-start rounded-sm bg-background px-1.5 py-0.5 text-[10px] font-semibold uppercase text-foreground-subtle">
            {book.format}
          </span>
        </div>
      )}
    </div>
  );
}

function DriveBookCard({
  book,
  selected,
  onSelect,
  onDownload,
  downloadDisabled,
}: {
  book: DriveBookEntry;
  selected: boolean;
  onSelect: () => void;
  onDownload: () => void;
  downloadDisabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSelect();
      }}
      className={`group flex cursor-pointer flex-col gap-2 rounded-sm p-1.5 transition-colors ${
        selected ? "bg-surface-muted ring-1 ring-focus-ring" : "hover:bg-surface-muted/60"
      }`}
    >
      <div className="relative">
        <Cover book={book} />
        {book.inLibrary ? (
          <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-sm bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
            <Check size={10} />
            {t("library:drive.inLibrary")}
          </span>
        ) : (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDownload();
            }}
            disabled={downloadDisabled}
            title={t("library:drive.download")}
            aria-label={t("library:drive.download")}
            className="absolute bottom-1.5 right-1.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm bg-overlay text-foreground opacity-0 shadow transition-opacity hover:bg-primary hover:text-primary-foreground focus:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed"
          >
            <Download size={15} />
          </button>
        )}
      </div>
      <div className="min-w-0 px-0.5">
        <p className="line-clamp-2 text-xs font-medium leading-4" title={book.title}>{book.title}</p>
        {book.author && <p className="truncate text-[11px] text-foreground-subtle">{book.author}</p>}
        <p className="mt-0.5 text-[10px] uppercase text-foreground-subtle">
          {book.format} · {formatFileSize(book.size)}
        </p>
      </div>
    </div>
  );
}

function DriveBookDetails({
  book,
  onClose,
  onDownload,
  onOpenInDrive,
  downloadDisabled,
}: {
  book: DriveBookEntry;
  onClose: () => void;
  onDownload: () => void;
  onOpenInDrive?: () => void;
  downloadDisabled: boolean;
}) {
  const { t } = useTranslation();
  const rows: Array<[string, string | undefined]> = [
    [t("library:drive.details.file"), book.name],
    [t("library:drive.details.format"), book.format.toUpperCase()],
    [t("library:drive.details.size"), formatFileSize(book.size)],
    [t("library:drive.details.modified"), book.modifiedTime ? formatShortDate(book.modifiedTime) : undefined],
    [t("library:drive.details.created"), book.createdTime ? formatShortDate(book.createdTime) : undefined],
    [t("library:drive.details.origin"), t(book.fromLyceum ? "library:drive.details.fromLyceum" : "library:drive.details.fromDrive")],
  ];
  return (
    <aside className="flex w-72 flex-shrink-0 flex-col overflow-hidden rounded-sm border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-medium uppercase tracking-wider text-foreground-subtle">{t("library:drive.details.title")}</span>
        <button type="button" onClick={onClose} className="cursor-pointer rounded-sm p-1 text-foreground-subtle hover:bg-surface-muted hover:text-foreground">
          <X size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <Cover book={book} className="mx-auto mb-4 w-40" />
        <h3 className="text-sm font-semibold leading-5">{book.title}</h3>
        {book.author && <p className="mb-3 text-xs text-foreground-muted">{book.author}</p>}
        <div className="mb-4 flex flex-col gap-2">
          {book.inLibrary ? (
            <span className="flex items-center justify-center gap-2 rounded-sm bg-primary-muted px-3 py-2 text-xs font-medium text-primary">
              <Check size={14} />
              {t("library:drive.alreadyInLibrary")}
            </span>
          ) : (
            <button
              type="button"
              onClick={onDownload}
              disabled={downloadDisabled}
              className="flex cursor-pointer items-center justify-center gap-2 rounded-sm bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download size={14} />
              {t("library:drive.downloadToLibrary")}
            </button>
          )}
          {onOpenInDrive && (
            <button
              type="button"
              onClick={onOpenInDrive}
              className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-border px-3 py-2 text-xs hover:bg-surface-muted"
            >
              <ExternalLink size={14} />
              {t("library:drive.openInDrive")}
            </button>
          )}
        </div>
        <dl className="space-y-2 text-xs">
          {rows.filter(([, value]) => value).map(([label, value]) => (
            <div key={label}>
              <dt className="text-[11px] text-foreground-subtle">{label}</dt>
              <dd className="break-words text-foreground">{value}</dd>
            </div>
          ))}
          {book.description && (
            <div>
              <dt className="text-[11px] text-foreground-subtle">{t("library:drive.details.description")}</dt>
              <dd className="whitespace-pre-line break-words text-foreground">{book.description}</dd>
            </div>
          )}
        </dl>
      </div>
    </aside>
  );
}
