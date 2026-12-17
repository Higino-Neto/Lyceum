import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  refreshGoogleAccessToken,
  revokeGoogleToken,
  signInWithGoogle,
  type GoogleOAuthClient,
} from "./google-oauth";
import type { SecretStore } from "./kindle-email";
import type {
  DriveBackupCandidate,
  DriveBackupOptions,
  DriveBackupResult,
  DriveBookEntry,
  DriveDownloadResult,
  DriveFolderEntry,
  DriveListing,
  DriveListOptions,
  DriveProgressPayload,
  DriveStatus,
} from "./google-drive-types";

export type * from "./google-drive-types";

/**
 * Google Drive as a library source: the user picks books in the Google
 * Picker, Lyceum shows them (with Drive's own metadata and preview images),
 * downloads them into the library, and backs the library up to a "Lyceum"
 * folder.
 *
 * Scope: only `drive.file`, so Lyceum sees just the files the user picked and
 * the ones it created itself (the backup). Lyceum never modifies or deletes
 * files it did not create.
 */
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const DRIVE_SCOPES = [DRIVE_FILE_SCOPE];
/** Bumped when the requested scopes change: older tokens are dropped and the user connects again. */
const SCOPE_VERSION = 2;

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const BACKUP_FOLDER_NAME = "Lyceum";
const OTHER_FOLDER_NAME = "Outros";
/** Resumable uploads must send chunks in multiples of 256 KiB. */
const UPLOAD_CHUNK_BYTES = 32 * 256 * 1024;
const FILE_FIELDS = "id,name,mimeType,size,modifiedTime,createdTime,description,sha256Checksum,webViewLink,hasThumbnail,appProperties,parents";
const DRIVE_BOOK_EXTENSIONS = new Set([
  ".pdf", ".epub", ".mobi", ".azw", ".azw3", ".azw4", ".kfx", ".prc",
  ".txt", ".docx", ".html", ".cbz", ".cbr", ".fb2", ".djvu",
]);

export class DriveError extends Error {
  constructor(readonly code: "not-connected" | "not-available" | "auth-expired" | "network" | "canceled" | "unknown", message?: string) {
    super(message || code);
    this.name = "DriveError";
  }
}

interface DriveApiFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  description?: string;
  sha256Checksum?: string;
  webViewLink?: string;
  hasThumbnail?: boolean;
  thumbnailLink?: string;
  appProperties?: Record<string, string>;
  parents?: string[];
}

/** One library book as the backup sees it. */
export interface LocalBackupBook {
  fileHash: string;
  filePath: string;
  title?: string | null;
  author?: string | null;
  thumbnailPath?: string | null;
}

export interface LibraryRootRef {
  type: "library" | "source";
  label: string;
  path: string;
}

export interface GoogleDriveDependencies {
  googleClient?: GoogleOAuthClient;
  openBrowser?: (url: string) => Promise<void> | void;
  secrets: SecretStore;
  configPath: string;
  thumbnailCacheDir: string;
  libraryPath: () => string;
  hasLocalHash: (fileHash: string) => boolean;
  listLocalBooks: () => LocalBackupBook[];
  libraryRoots: () => LibraryRootRef[];
  uniqueFilePath: (directory: string, fileName: string) => string;
  /** Small JPEG of a cover for Drive's preview (contentHints.thumbnail); undefined when unavailable. */
  coverThumbnail?: (imagePath: string) => Promise<Buffer | undefined>;
  fetch?: typeof fetch;
}

interface StoredDriveConfig {
  email?: string;
  encryptedRefreshToken?: string;
  scopeVersion?: number;
}

export function isDriveBookName(name: string) {
  return DRIVE_BOOK_EXTENSIONS.has(path.extname(name).toLowerCase());
}

/** Escapes a value for a Drive query string literal. */
export function driveQueryLiteral(value: string) {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/**
 * Title/author from a file name: drops release tags like "(z-lib.org)" or
 * "[2019]" and reads "Author - Title" when the name has that shape.
 */
export function guessBookFromFileName(fileName: string): { title: string; author?: string } {
  const stem = path.basename(fileName, path.extname(fileName))
    .replace(/[_]+/g, " ")
    .replace(/\((?:z-lib(?:\.org)?|libgen[^)]*|anna'?s archive[^)]*)\)/gi, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const separator = stem.indexOf(" - ");
  if (separator > 0) {
    const author = stem.slice(0, separator).trim();
    const title = stem.slice(separator + 3).trim();
    if (author && title && author.split(" ").length <= 6) return { title, author };
  }
  return { title: stem || fileName };
}

/** Drive limits each appProperty to 124 bytes of key + value (UTF-8). */
export function clampAppProperty(key: string, value: string) {
  const budget = 124 - Buffer.byteLength(key, "utf8");
  let result = value;
  while (Buffer.byteLength(result, "utf8") > budget) result = result.slice(0, -1);
  return result;
}

export function toDriveBook(file: DriveApiFile, hasLocalHash: (hash: string) => boolean): DriveBookEntry {
  const fromLyceum = file.appProperties?.lyceumBackup === "1";
  const guess = guessBookFromFileName(file.name);
  const sha256 = (file.sha256Checksum || file.appProperties?.lyceumHash)?.toLowerCase();
  return {
    id: file.id,
    name: file.name,
    title: (fromLyceum && file.appProperties?.title) || guess.title,
    author: (fromLyceum && file.appProperties?.author) || guess.author,
    format: path.extname(file.name).slice(1).toLowerCase(),
    mimeType: file.mimeType,
    size: file.size ? Number(file.size) : undefined,
    modifiedTime: file.modifiedTime,
    createdTime: file.createdTime,
    description: file.description || undefined,
    sha256,
    webViewLink: file.webViewLink,
    hasThumbnail: Boolean(file.hasThumbnail),
    inLibrary: Boolean(sha256 && hasLocalHash(sha256)),
    fromLyceum,
    parents: file.parents,
  };
}

/** Folder segments (inside the Drive backup folder) that mirror where a book lives locally. */
export function backupFolderSegments(filePath: string, roots: LibraryRootRef[]): string[] {
  const resolved = path.resolve(filePath);
  // Longest root first so a source folder inside the library wins.
  const sorted = [...roots].sort((a, b) => b.path.length - a.path.length);
  for (const root of sorted) {
    const relative = path.relative(path.resolve(root.path), resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) continue;
    const parts = relative.split(path.sep).filter(Boolean).slice(0, -1);
    return root.type === "library" ? parts : [root.label, ...parts];
  }
  return [OTHER_FOLDER_NAME];
}

/** Where a book lives, for the backup picker: the library or source folder label, then its subfolders. */
export function displayFolderSegments(filePath: string, roots: LibraryRootRef[]): { folder: string[]; root: "library" | "source" | "other" } {
  const resolved = path.resolve(filePath);
  const sorted = [...roots].sort((a, b) => b.path.length - a.path.length);
  for (const root of sorted) {
    const relative = path.relative(path.resolve(root.path), resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) continue;
    return { folder: [root.label, ...relative.split(path.sep).filter(Boolean).slice(0, -1)], root: root.type };
  }
  return { folder: [OTHER_FOLDER_NAME], root: "other" };
}

export function safeLocalFileName(name: string) {
  const cleaned = Array.from(name, (char) => (char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? "_" : char)).join("").trim();
  return cleaned.replace(/^\.+/, "") || "book";
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DriveError("canceled");
}

export class GoogleDriveService {
  private sessionRefreshToken: string | undefined;
  private accessToken: { value: string; expiresAt: number } | undefined;
  private signInController: AbortController | undefined;
  private thumbnailSlots = 0;
  private thumbnailQueue: Array<() => void> = [];

  constructor(private readonly deps: GoogleDriveDependencies) {}

  private get fetchImpl() {
    return this.deps.fetch ?? fetch;
  }

  // ── Connection ─────────────────────────────────────────────────────────

  private read(): StoredDriveConfig {
    try {
      return JSON.parse(fs.readFileSync(this.deps.configPath, "utf8")) as StoredDriveConfig;
    } catch {
      return {};
    }
  }

  private write(config: StoredDriveConfig) {
    fs.mkdirSync(path.dirname(this.deps.configPath), { recursive: true });
    const tempPath = `${this.deps.configPath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tempPath, this.deps.configPath);
  }

  private encryptionAvailable() {
    try {
      return this.deps.secrets.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private refreshToken(config = this.read()) {
    if (this.sessionRefreshToken) return this.sessionRefreshToken;
    if (config.scopeVersion !== SCOPE_VERSION) return undefined;
    if (!config.encryptedRefreshToken || !this.encryptionAvailable()) return undefined;
    try {
      return this.deps.secrets.decryptString(Buffer.from(config.encryptedRefreshToken, "base64"));
    } catch {
      return undefined;
    }
  }

  private client() {
    return this.deps.googleClient?.clientId ? this.deps.googleClient : undefined;
  }

  getStatus(): DriveStatus {
    const config = this.read();
    const connected = Boolean(this.refreshToken(config));
    return {
      available: Boolean(this.client()),
      connected,
      email: connected ? config.email : undefined,
      persisted: Boolean(config.encryptedRefreshToken),
    };
  }

  /**
   * Opens Google's consent screen followed by the Google Picker: connecting
   * and adding books are the same step. Returns how many files were picked.
   */
  async connect(): Promise<{ status: DriveStatus; pickedIds: string[] }> {
    const client = this.client();
    if (!client || !this.deps.openBrowser) throw new DriveError("not-available");
    this.signInController?.abort();
    const controller = new AbortController();
    this.signInController = controller;
    try {
      const tokens = await signInWithGoogle(client, this.deps.openBrowser, {
        scopes: DRIVE_SCOPES,
        signal: controller.signal,
        loginHint: this.read().email,
        pickFiles: { multiple: true },
      });
      const encryptedRefreshToken = this.encryptionAvailable()
        ? this.deps.secrets.encryptString(tokens.refreshToken!).toString("base64")
        : undefined;
      // No OS keychain: keep the token in memory only, never in clear text on disk.
      this.sessionRefreshToken = encryptedRefreshToken ? undefined : tokens.refreshToken;
      this.accessToken = { value: tokens.accessToken, expiresAt: tokens.expiresAt };
      const email = tokens.email ?? await this.accountEmail(tokens.accessToken);
      this.write({ email, encryptedRefreshToken, scopeVersion: SCOPE_VERSION });
      return { status: this.getStatus(), pickedIds: tokens.pickedFileIds ?? [] };
    } finally {
      if (this.signInController === controller) this.signInController = undefined;
    }
  }

  /** The picker flow carries no `email` scope; Drive's `about` still names the account. */
  private async accountEmail(accessToken: string): Promise<string | undefined> {
    try {
      const response = await this.fetchImpl(`${API}/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!response.ok) return undefined;
      return ((await response.json()) as { user?: { emailAddress?: string } }).user?.emailAddress;
    } catch {
      return undefined;
    }
  }

  cancelConnect() {
    this.signInController?.abort();
  }

  async disconnect(): Promise<DriveStatus> {
    const token = this.refreshToken();
    this.sessionRefreshToken = undefined;
    this.accessToken = undefined;
    this.write({});
    if (token) await revokeGoogleToken(token);
    return this.getStatus();
  }

  private async token(forceRefresh = false) {
    if (!forceRefresh && this.accessToken && this.accessToken.expiresAt - 60_000 > Date.now()) return this.accessToken.value;
    const client = this.client();
    if (!client) throw new DriveError("not-available");
    const refreshToken = this.refreshToken();
    if (!refreshToken) throw new DriveError("not-connected");
    try {
      const tokens = await refreshGoogleAccessToken(client, refreshToken);
      this.accessToken = { value: tokens.accessToken, expiresAt: tokens.expiresAt };
      return tokens.accessToken;
    } catch (error) {
      if (/expirou|revogada/i.test(error instanceof Error ? error.message : "")) throw new DriveError("auth-expired");
      throw new DriveError("network", error instanceof Error ? error.message : String(error));
    }
  }

  /** Authorized request; retries once with a fresh token on 401. */
  private async request(url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      throwIfAborted(signal);
      const accessToken = await this.token(attempt > 0);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          ...init,
          signal,
          headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${accessToken}` },
        });
      } catch (error) {
        if (signal?.aborted) throw new DriveError("canceled");
        throw new DriveError("network", error instanceof Error ? error.message : String(error));
      }
      if (response.status === 401 && attempt === 0) continue;
      if (!response.ok && response.status !== 308) {
        const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
        if (response.status === 401) throw new DriveError("auth-expired", body.error?.message);
        throw new DriveError("unknown", body.error?.message || `Drive HTTP ${response.status}`);
      }
      return response;
    }
    throw new DriveError("auth-expired");
  }

  private async json<T>(url: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
    return await (await this.request(url, init, signal)).json() as T;
  }

  private async listFiles(query: string, fields = FILE_FIELDS, signal?: AbortSignal): Promise<DriveApiFile[]> {
    const files: DriveApiFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: query,
        fields: `nextPageToken,files(${fields})`,
        pageSize: "1000",
        orderBy: "folder,name_natural",
        spaces: "drive",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const page = await this.json<{ files?: DriveApiFile[]; nextPageToken?: string }>(`${API}/files?${params}`, undefined, signal);
      files.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  private async getFile(fileId: string, fields = FILE_FIELDS) {
    return this.json<DriveApiFile>(`${API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}&supportsAllDrives=true`);
  }

  // ── Browsing ───────────────────────────────────────────────────────────

  /**
   * With `drive.file` Drive only returns what the user picked and what Lyceum
   * created, wherever it sits. The top level is therefore every picked book
   * plus the backup folder; the backup folder is browsed by folder as before.
   */
  async list(options: DriveListOptions = {}): Promise<DriveListing> {
    const search = options.query?.trim();
    const folderId = options.folderId || "root";
    const atTop = !search && folderId === "root";
    const query = search
      ? `name contains ${driveQueryLiteral(search)} and trashed = false`
      : atTop
        ? "trashed = false"
        : `${driveQueryLiteral(folderId)} in parents and trashed = false`;
    const files = await this.listFiles(query);
    const folders: DriveFolderEntry[] = [];
    const books: DriveBookEntry[] = [];
    for (const file of files) {
      if (file.mimeType === FOLDER_MIME) {
        if (!atTop || file.appProperties?.lyceumBackupRoot === "1") folders.push({ id: file.id, name: file.name, modifiedTime: file.modifiedTime });
      } else if (isDriveBookName(file.name)) {
        const book = toDriveBook(file, this.deps.hasLocalHash);
        if (!atTop || !book.fromLyceum) books.push(book);
      }
    }
    return { folderId, folders, books, path: search || atTop ? [] : await this.breadcrumb(folderId) };
  }

  /** Walks up while Lyceum can see the parent (its own backup folders). */
  private async breadcrumb(folderId: string): Promise<DriveFolderEntry[]> {
    const trail: DriveFolderEntry[] = [];
    let current: string | undefined = folderId;
    for (let depth = 0; current && depth < 24; depth += 1) {
      let folder: DriveApiFile;
      try {
        folder = await this.getFile(current, "id,name,parents,appProperties");
      } catch {
        break;
      }
      trail.unshift({ id: folder.id, name: folder.name });
      if (folder.appProperties?.lyceumBackupRoot === "1") break;
      current = folder.parents?.[0];
    }
    return trail;
  }

  /** Drive's preview image as a data URL, cached on disk per file version. */
  async thumbnail(fileId: string): Promise<string | null> {
    await this.acquireThumbnailSlot();
    try {
      const file = await this.getFile(fileId, "id,modifiedTime,thumbnailLink");
      if (!file.thumbnailLink) return null;
      const version = crypto.createHash("sha1").update(`${file.id}|${file.modifiedTime || ""}`).digest("hex");
      const cachePath = path.join(this.deps.thumbnailCacheDir, `${version}.img`);
      let bytes: Buffer;
      if (fs.existsSync(cachePath)) {
        bytes = await fs.promises.readFile(cachePath);
      } else {
        // thumbnailLink ends in "=s220"; ask for a sharper image for HiDPI covers.
        const link = file.thumbnailLink.replace(/=s\d+$/, "=s480");
        const response = await this.request(link);
        bytes = Buffer.from(await response.arrayBuffer());
        await fs.promises.mkdir(this.deps.thumbnailCacheDir, { recursive: true });
        await fs.promises.writeFile(cachePath, bytes);
      }
      const mime = bytes[0] === 0x89 ? "image/png" : bytes.subarray(8, 12).toString() === "WEBP" ? "image/webp" : "image/jpeg";
      return `data:${mime};base64,${bytes.toString("base64")}`;
    } finally {
      this.releaseThumbnailSlot();
    }
  }

  private acquireThumbnailSlot() {
    if (this.thumbnailSlots < 6) {
      this.thumbnailSlots += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => this.thumbnailQueue.push(() => {
      this.thumbnailSlots += 1;
      resolve();
    }));
  }

  private releaseThumbnailSlot() {
    this.thumbnailSlots -= 1;
    this.thumbnailQueue.shift()?.();
  }

  // ── Download ───────────────────────────────────────────────────────────

  /**
   * Downloads books into the library. A folder keeps its name and subfolders
   * (library/<folder>/...); single files go to `targetFolder` (library-relative).
   * Books already in the library (same bytes) are skipped.
   */
  async download(
    input: { fileIds?: string[]; folderId?: string; targetFolder?: string },
    onProgress?: (progress: DriveProgressPayload) => void,
    signal?: AbortSignal,
  ): Promise<DriveDownloadResult> {
    const libraryPath = path.resolve(this.deps.libraryPath());
    const items: Array<{ file: DriveBookEntry; directory: string }> = [];
    let targetFolder = (input.targetFolder || "").replace(/^[/\\]+/, "");

    if (input.folderId) {
      const folder = await this.getFile(input.folderId, "id,name");
      targetFolder = path.join(targetFolder, safeLocalFileName(folder.name));
      await this.collectFolder(folder.id, path.join(libraryPath, targetFolder), items, 0, signal);
    }
    const singleDirectory = path.resolve(libraryPath, targetFolder);
    if (singleDirectory !== libraryPath && !singleDirectory.startsWith(libraryPath + path.sep)) {
      throw new DriveError("unknown", "Destino fora da biblioteca.");
    }
    for (const fileId of input.fileIds ?? []) {
      const file = await this.getFile(fileId);
      if (isDriveBookName(file.name)) items.push({ file: toDriveBook(file, this.deps.hasLocalHash), directory: singleDirectory });
    }

    const result: DriveDownloadResult = { downloaded: 0, skipped: 0, failed: 0, targetFolder, errors: [] };
    for (const [index, { file, directory }] of items.entries()) {
      throwIfAborted(signal);
      onProgress?.({ operation: "download", done: index, total: items.length, current: file.name, bytesTotal: file.size });
      if (file.sha256 && this.deps.hasLocalHash(file.sha256)) {
        result.skipped += 1;
        continue;
      }
      try {
        const saved = await this.downloadOne(file, directory, (bytesDone) => {
          onProgress?.({ operation: "download", done: index, total: items.length, current: file.name, bytesDone, bytesTotal: file.size });
        }, signal);
        if (saved) result.downloaded += 1;
        else result.skipped += 1;
      } catch (error) {
        if (error instanceof DriveError && error.code === "canceled") throw error;
        result.failed += 1;
        result.errors.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    onProgress?.({ operation: "download", done: items.length, total: items.length });
    return result;
  }

  private async collectFolder(
    folderId: string,
    directory: string,
    items: Array<{ file: DriveBookEntry; directory: string }>,
    depth: number,
    signal?: AbortSignal,
  ) {
    if (depth > 12) return;
    const files = await this.listFiles(`${driveQueryLiteral(folderId)} in parents and trashed = false`, FILE_FIELDS, signal);
    for (const file of files) {
      if (file.mimeType === FOLDER_MIME) {
        await this.collectFolder(file.id, path.join(directory, safeLocalFileName(file.name)), items, depth + 1, signal);
      } else if (isDriveBookName(file.name)) {
        items.push({ file: toDriveBook(file, this.deps.hasLocalHash), directory });
      }
    }
  }

  /** Streams one file to disk; returns false when the bytes turned out to be in the library already. */
  private async downloadOne(file: DriveBookEntry, directory: string, onBytes: (bytes: number) => void, signal?: AbortSignal) {
    await fs.promises.mkdir(directory, { recursive: true });
    const response = await this.request(`${API}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, {}, signal);
    if (!response.body) throw new DriveError("network", "Resposta vazia do Drive.");
    const tempPath = path.join(directory, `.${file.id}.lyceum-download`);
    const hash = crypto.createHash("sha256");
    const output = fs.createWriteStream(tempPath);
    let received = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        throwIfAborted(signal);
        hash.update(value);
        received += value.byteLength;
        if (!output.write(value)) await new Promise<void>((resolve) => output.once("drain", () => resolve()));
        onBytes(received);
      }
      await new Promise<void>((resolve, reject) => output.end((error?: Error | null) => (error ? reject(error) : resolve())));
    } catch (error) {
      output.destroy();
      await fs.promises.rm(tempPath, { force: true });
      if (signal?.aborted) throw new DriveError("canceled");
      throw error;
    }
    if (this.deps.hasLocalHash(hash.digest("hex"))) {
      await fs.promises.rm(tempPath, { force: true });
      return false;
    }
    const destination = this.deps.uniqueFilePath(directory, safeLocalFileName(file.name));
    await fs.promises.rename(tempPath, destination);
    if (file.modifiedTime) {
      const mtime = new Date(file.modifiedTime);
      if (!Number.isNaN(mtime.getTime())) await fs.promises.utimes(destination, new Date(), mtime).catch(() => undefined);
    }
    return true;
  }

  // ── Backup ─────────────────────────────────────────────────────────────

  /** Hashes of the books already in Drive: Lyceum's backup and, optionally, every book Lyceum can see. */
  private async driveHashes(anywhere: boolean, signal?: AbortSignal) {
    const existing = new Set<string>();
    const backedUp = await this.listFiles(
      "appProperties has { key='lyceumBackup' and value='1' } and trashed = false",
      "id,sha256Checksum,appProperties",
      signal,
    );
    for (const file of backedUp) {
      const hash = (file.sha256Checksum || file.appProperties?.lyceumHash)?.toLowerCase();
      if (hash) existing.add(hash);
    }
    if (anywhere) {
      const everything = await this.listFiles(`mimeType != '${FOLDER_MIME}' and trashed = false`, "id,name,sha256Checksum", signal);
      for (const file of everything) if (file.sha256Checksum && isDriveBookName(file.name)) existing.add(file.sha256Checksum.toLowerCase());
    }
    return existing;
  }

  /** Library books, one per distinct file. */
  private localBooks() {
    const seen = new Set<string>();
    return this.deps.listLocalBooks().filter((book) => {
      const hash = book.fileHash?.toLowerCase();
      if (!hash || seen.has(hash) || !book.filePath) return false;
      seen.add(hash);
      return true;
    });
  }

  /** Every library book with the Drive folder it would go to and whether Drive already has it. */
  async backupCandidates(signal?: AbortSignal): Promise<DriveBackupCandidate[]> {
    const inDrive = await this.driveHashes(true, signal);
    const roots = this.deps.libraryRoots();
    return this.localBooks().map((book) => {
      const fileName = path.basename(book.filePath);
      let size: number | undefined;
      try {
        size = fs.statSync(book.filePath).size;
      } catch {
        size = undefined;
      }
      return {
        fileHash: book.fileHash.toLowerCase(),
        fileName,
        title: book.title || guessBookFromFileName(fileName).title,
        author: book.author || undefined,
        size,
        ...displayFolderSegments(book.filePath, roots),
        inDrive: inDrive.has(book.fileHash.toLowerCase()),
      };
    });
  }

  /**
   * Uploads library books to "My Drive/Lyceum" (all of them, or only
   * `fileHashes`), mirroring local folders (source folders become subfolders
   * named after them). Books whose bytes are already backed up (or,
   * optionally, anywhere in Drive) are skipped, so the backup can be run
   * again at any time and only sends what is new.
   */
  async backup(
    options: DriveBackupOptions = {},
    onProgress?: (progress: DriveProgressPayload) => void,
    signal?: AbortSignal,
  ): Promise<DriveBackupResult> {
    const rootId = await this.ensureBackupRoot(signal);
    const existing = await this.driveHashes(options.skipExistingAnywhere !== false, signal);
    const only = options.fileHashes ? new Set(options.fileHashes.map((hash) => hash.toLowerCase())) : undefined;
    const books = this.localBooks().filter((book) => !only || only.has(book.fileHash.toLowerCase()));
    const roots = this.deps.libraryRoots();
    const folderCache = new Map<string, string>([["", rootId]]);
    const result: DriveBackupResult = {
      uploaded: 0,
      skipped: 0,
      failed: 0,
      folderId: rootId,
      folderLink: `https://drive.google.com/drive/folders/${rootId}`,
      errors: [],
    };

    for (const [index, book] of books.entries()) {
      throwIfAborted(signal);
      const fileName = path.basename(book.filePath);
      onProgress?.({ operation: "backup", done: index, total: books.length, current: fileName });
      if (existing.has(book.fileHash.toLowerCase())) {
        result.skipped += 1;
        continue;
      }
      try {
        const stats = await fs.promises.stat(book.filePath);
        const parentId = await this.ensureFolderPath(backupFolderSegments(book.filePath, roots), folderCache, signal);
        await this.uploadBook(book, fileName, stats.size, parentId, (bytesDone) => {
          onProgress?.({ operation: "backup", done: index, total: books.length, current: fileName, bytesDone, bytesTotal: stats.size });
        }, signal);
        existing.add(book.fileHash.toLowerCase());
        result.uploaded += 1;
      } catch (error) {
        if (error instanceof DriveError && error.code === "canceled") throw error;
        result.failed += 1;
        result.errors.push(`${fileName}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    onProgress?.({ operation: "backup", done: books.length, total: books.length });
    return result;
  }

  private async ensureBackupRoot(signal?: AbortSignal) {
    const found = await this.listFiles(
      `appProperties has { key='lyceumBackupRoot' and value='1' } and mimeType = '${FOLDER_MIME}' and trashed = false`,
      "id",
      signal,
    );
    if (found[0]) return found[0].id;
    return this.createFolder(BACKUP_FOLDER_NAME, "root", { lyceumBackupRoot: "1" }, signal);
  }

  private async createFolder(name: string, parentId: string, appProperties: Record<string, string> = {}, signal?: AbortSignal) {
    const created = await this.json<{ id: string }>(`${API}/files?fields=id&supportsAllDrives=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId], appProperties: { lyceumBackup: "folder", ...appProperties } }),
    }, signal);
    return created.id;
  }

  private async ensureFolderPath(segments: string[], cache: Map<string, string>, signal?: AbortSignal) {
    let key = "";
    let parentId = cache.get("")!;
    for (const segment of segments) {
      key = key ? `${key}/${segment}` : segment;
      const cached = cache.get(key);
      if (cached) {
        parentId = cached;
        continue;
      }
      const existing = await this.listFiles(
        `${driveQueryLiteral(parentId)} in parents and name = ${driveQueryLiteral(segment)} and mimeType = '${FOLDER_MIME}' and trashed = false`,
        "id",
        signal,
      );
      parentId = existing[0]?.id ?? await this.createFolder(segment, parentId, {}, signal);
      cache.set(key, parentId);
    }
    return parentId;
  }

  private async uploadBook(
    book: LocalBackupBook,
    fileName: string,
    size: number,
    parentId: string,
    onBytes: (bytes: number) => void,
    signal?: AbortSignal,
  ) {
    const appProperties: Record<string, string> = {
      lyceumBackup: "1",
      lyceumHash: book.fileHash.toLowerCase(),
    };
    if (book.title) appProperties.title = clampAppProperty("title", book.title);
    if (book.author) appProperties.author = clampAppProperty("author", book.author);
    const metadata: Record<string, unknown> = {
      name: fileName,
      parents: [parentId],
      appProperties,
      ...(book.author || book.title ? { description: [book.title, book.author].filter(Boolean).join(" — ") } : {}),
    };
    if (book.thumbnailPath && this.deps.coverThumbnail && fs.existsSync(book.thumbnailPath)) {
      const cover = await this.deps.coverThumbnail(book.thumbnailPath).catch(() => undefined);
      if (cover && cover.byteLength < 1_500_000) {
        metadata.contentHints = { thumbnail: { image: cover.toString("base64url"), mimeType: "image/jpeg" } };
      }
    }

    const start = await this.request(`${UPLOAD_API}/files?uploadType=resumable&fields=id&supportsAllDrives=true`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(size),
      },
      body: JSON.stringify(metadata),
    }, signal);
    const sessionUrl = start.headers.get("location");
    if (!sessionUrl) throw new DriveError("unknown", "O Drive não abriu a sessão de envio.");

    if (size === 0) {
      await this.request(sessionUrl, { method: "PUT", headers: { "Content-Range": "bytes */0" } }, signal);
      return;
    }
    const handle = await fs.promises.open(book.filePath, "r");
    try {
      let offset = 0;
      while (offset < size) {
        throwIfAborted(signal);
        const length = Math.min(UPLOAD_CHUNK_BYTES, size - offset);
        const chunk = Buffer.alloc(length);
        await handle.read(chunk, 0, length, offset);
        const response = await this.request(sessionUrl, {
          method: "PUT",
          headers: { "Content-Range": `bytes ${offset}-${offset + length - 1}/${size}` },
          body: new Uint8Array(chunk),
        }, signal);
        if (response.status === 308) {
          const range = response.headers.get("range");
          offset = range ? Number(range.split("-")[1]) + 1 : offset + length;
        } else {
          offset = size;
        }
        onBytes(offset);
      }
    } finally {
      await handle.close();
    }
  }
}
