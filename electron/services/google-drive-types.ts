/** Renderer-facing contract of the Google Drive integration (types only, safe to import from the preload). */

export interface DriveStatus {
  /** A Google OAuth client is bundled with this build. */
  available: boolean;
  connected: boolean;
  email?: string;
  /** False when the OS keychain is unavailable: the connection lasts only for this session. */
  persisted: boolean;
}

export interface DriveFolderEntry {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface DriveBookEntry {
  id: string;
  /** File name as stored in Drive. */
  name: string;
  /** Lyceum metadata (books backed up by Lyceum) or a guess from the file name. */
  title: string;
  author?: string;
  /** Lower-case extension without the dot ("epub", "pdf"...). */
  format: string;
  mimeType: string;
  size?: number;
  modifiedTime?: string;
  createdTime?: string;
  description?: string;
  sha256?: string;
  webViewLink?: string;
  /** Drive has a preview image (fetched separately with getDriveThumbnail). */
  hasThumbnail: boolean;
  /** The same bytes are already in the Lyceum library. */
  inLibrary: boolean;
  /** Uploaded by Lyceum's backup (carries title/author/cover). */
  fromLyceum: boolean;
  parents?: string[];
}

export interface DriveListing {
  folderId: string;
  folders: DriveFolderEntry[];
  books: DriveBookEntry[];
  /** Breadcrumb from "My Drive" to the listed folder (empty for the root and for searches). */
  path: DriveFolderEntry[];
}

export interface DriveListOptions {
  folderId?: string;
  /** Searches every folder by name instead of listing one. */
  query?: string;
}

/** IPC result: on success the payload fields are set, otherwise `error`/`code`. */
export type DriveResult<T> = { success: boolean; error?: string; code?: DriveErrorCode } & Partial<T>;

export type DriveErrorCode = "not-connected" | "not-available" | "auth-expired" | "network" | "canceled" | "unknown";

export interface DriveDownloadResult {
  downloaded: number;
  skipped: number;
  failed: number;
  /** Library-relative folder the files went to ("" = library root). */
  targetFolder: string;
  errors: string[];
}

export interface DriveBackupOptions {
  /** Skip books whose bytes already exist anywhere in Drive (not only in the backup folder). */
  skipExistingAnywhere?: boolean;
  /** Back up only these books (library file hashes); the whole library when omitted. */
  fileHashes?: string[];
}

/** One library book offered in the backup picker. */
export interface DriveBackupCandidate {
  fileHash: string;
  fileName: string;
  title: string;
  author?: string;
  size?: number;
  /** Folder path the backup mirrors, first segment is the library or source folder label. */
  folder: string[];
  /** What the first folder segment is: the library itself, a source folder, or neither ("Outros"). */
  root: "library" | "source" | "other";
  /** The same bytes are already in Drive (Lyceum backup or a file Lyceum can see). */
  inDrive: boolean;
}

export interface DriveBackupResult {
  uploaded: number;
  skipped: number;
  failed: number;
  folderId?: string;
  folderLink?: string;
  errors: string[];
}

export interface DriveProgressPayload {
  operation: "download" | "backup";
  done: number;
  total: number;
  /** Name of the file being transferred. */
  current?: string;
  bytesDone?: number;
  bytesTotal?: number;
}
