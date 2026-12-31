/**
 * E-readers plugged in over USB: mounted volumes (all platforms) and MTP
 * devices on Windows (through Shell.Application in PowerShell).
 */
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { extractEpubMetadata as extractEpubMetadataMainThread, extractPdfMetadata as extractMetadataMainThread, BookFileType } from "./document-processing";
import { generateThumbnailInWorker, inspectBookFile, inspectKindleBookInWorker } from "../workers/processingClient";
import { getCandidateVolumeRoots } from "./removable-volumes";
import { ensureLinuxMtpEreadersMounted } from "./linux-mtp";
import { stripKindleFileNameSuffix, type KindleBookDetails } from "./kindle-book-inspector";
import { sendToMainWindow } from "../app/main-window";
import { deviceIdFrom, identifyDevice } from "./device-identity";
import { accountShelfBooks, allAccountBooks } from "./account-shelves";
import { keepBooks, knownDevices, lastBooks, markSeen, rememberDevice, withoutForgotten } from "./known-devices";
import type { ReaderKind, LibraryDevice } from "../../src/types/DeviceTypes";
import crypto from "crypto";
import fs from "fs";
import type { DocumentRecord, LibraryListResult } from "../../src/types/LibraryTypes";
import electron from "electron";
import { fuzzyScore, tokenizeSearchQuery } from "../../src/core/shared/fuzzySearch";
import { THUMBNAILS_DIR, isDirectory, safeReadDir } from "./file-service";

const { app } = electron;
const execFileAsync = promisify(execFile);
const USB_SCAN_INTERVAL_MS = 4000;

const USB_BOOK_EXTENSIONS = [
  ".pdf",
  ".epub",
  ".mobi",
  ".azw",
  ".azw3",
  ".azw4",
  ".kfx",
  ".prc",
  ".txt",
  ".cbz",
  ".cbr",
  ".fb2",
];

const EREADER_MARKERS = [
  "documents",
  "audible",
  "system",
  "kindle",
  ".kobo",
  "digital editions",
  ".adobe-digital-editions",
  "books",
];

function getReadableRootNames(rootPath: string): Set<string> {
  return new Set(safeReadDir(rootPath).map((item) => item.name.toLowerCase()));
}

function recognizeEreaderRoot(rootPath: string): Omit<UsbDeviceInfo, "name"> | null {
  const names = getReadableRootNames(rootPath);
  const hasMarker = EREADER_MARKERS.some((marker) => names.has(marker));
  const hasKindleShape =
    names.has("documents") &&
    (names.has("system") || names.has("audible") || names.has("fonts"));
  const hasKoboShape = names.has(".kobo") || names.has("digital editions");

  if (!hasMarker && !hasKindleShape && !hasKoboShape) {
    return null;
  }

  const kind: ReaderKind = hasKoboShape
    ? "kobo"
    : hasKindleShape
      ? "kindle"
      : "ereader";
  return { id: identifyDevice(rootPath, kind), rootPath, kind };
}

/** Where a Kindle keeps the passages marked, in the language of the device. */
export const KINDLE_CLIPPINGS = /^(my clippings|meus recortes|mis recortes|mes clippings|meine clippings|i miei ritagli|mijn clippings)\.txt$/i;

export function scanUsbDevices(): UsbDeviceInfo[] {
  const found = getCandidateVolumeRoots()
    .map(recognizeEreaderRoot)
    .filter((device): device is NonNullable<typeof device> => Boolean(device));
  // The memory and the card of one device are two places with books.
  const times = new Map<string, number>();
  const plugged = withoutForgotten(found.map((device) => {
    const time = (times.get(device.id) ?? 0) + 1;
    times.set(device.id, time);
    return time === 1 ? device : { ...device, id: deviceIdFrom(`${device.id}#${time}`) };
  }), "disk");
  const now = new Set(plugged.map((device) => device.id));
  const gone = [...pluggedIds].filter((id) => !now.has(id));
  pluggedIds = now;
  if (gone.length > 0) markSeen(gone);
  return plugged.map((device) => ({ ...device, name: rememberDevice(device.id, device.kind).name }));
}

function getUsbBookSearchRoots(device: UsbDeviceInfo): string[] {
  // A Kobo reads books from anywhere on it; its own folders start with a dot.
  if (device.kind === "kobo") return [device.rootPath];
  const preferred = [
    "documents",
    "Books",
    "books",
    "Digital Editions",
  ]
    .map((folder) => path.join(device.rootPath, folder))
    .filter((folder) => isDirectory(folder));

  return preferred.length > 0 ? preferred : [device.rootPath];
}

function getUsbBookFileType(filePath: string): string | null {
  const lowerPath = filePath.toLowerCase();
  if (lowerPath.endsWith(".kepub.epub")) return "epub";
  // The marks of the reader, not a book.
  if (KINDLE_CLIPPINGS.test(path.basename(lowerPath))) return null;
  const extension = path.extname(lowerPath);
  return USB_BOOK_EXTENSIONS.includes(extension) ? extension.slice(1) : null;
}

function collectUsbBookFiles(dir: string, maxDepth = 7): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const skipDirs = new Set([".trash", ".trashes", ".spotlight-v100", ".fseventsd"]);

  const walk = (currentDir: string, depth: number) => {
    if (depth > maxDepth || seen.has(currentDir)) return;
    seen.add(currentDir);

    for (const item of safeReadDir(currentDir)) {
      const fullPath = path.join(currentDir, item.name);
      if (item.isDirectory()) {
        const lowerName = item.name.toLowerCase();
        if (skipDirs.has(lowerName) || lowerName.startsWith(".kobo") || lowerName.startsWith(".adobe") || lowerName.endsWith(".sdr")) continue;
        walk(fullPath, depth + 1);
      } else if (item.isFile() && getUsbBookFileType(fullPath)) {
        results.push(fullPath);
      }
    }
  };

  walk(dir, 0);
  return results;
}

function parseTitleAndAuthorFromFileName(filePath: string): { title: string; author: string | null } {
  const fileName = path.basename(filePath)
    .replace(/\.kepub\.epub$/i, "")
    .replace(/\.(pdf|epub|mobi|azw|azw3|azw4|kfx|prc|txt|cbz|cbr|fb2)$/i, "");
  const parts = fileName.split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);

  if (parts.length >= 2) {
    return { title: parts.slice(1).join(" - "), author: parts[0] };
  }

  return { title: fileName || path.basename(filePath), author: null };
}

function getUsbBookSidecarMetadata(filePath: string): { title?: string; author?: string } {
  const dir = path.dirname(filePath);
  const baseName = path.basename(filePath, path.extname(filePath));
  const sdrDir = path.join(dir, `${baseName}.sdr`);

  if (!isDirectory(sdrDir)) return {};

  const jsonFile = safeReadDir(sdrDir)
    .filter((item) => item.isFile() && item.name.toLowerCase().endsWith(".json"))
    .map((item) => path.join(sdrDir, item.name))[0];

  if (!jsonFile) return {};

  try {
    const data = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    const author = Array.isArray(data.authors) ? data.authors.join(", ") : data.author;
    return {
      title: typeof data.title === "string" ? data.title : undefined,
      author: typeof author === "string" ? author : undefined,
    };
  } catch {
    return {};
  }
}

function parseJsonArray<T>(raw: string): T[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  return Array.isArray(parsed) ? parsed : [parsed];
}

export async function runWindowsPowerShellJson<T>(script: string): Promise<T[]> {
  if (process.platform !== "win32") return [];

  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    {
      windowsHide: true,
      maxBuffer: 1024 * 1024 * 16,
      timeout: 45_000,
    },
  );

  return parseJsonArray<T>(stdout);
}

async function getWindowsMtpBooks(): Promise<WindowsMtpBookEntry[]> {
  const extensions = USB_BOOK_EXTENSIONS.map((extension) => extension.slice(1)).join("|");
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject Shell.Application
$computer = $shell.Namespace(17)
$rows = New-Object System.Collections.Generic.List[object]
$skipFolders = @('.cache', 'dictionaries', '.trash', '.trashes')
$bookPattern = '\\.(${extensions})$'

function Add-BooksFromFolder($folderItem, [string]$relativePath, [string]$deviceName, [string]$devicePath, [int]$depth) {
  if ($depth -gt 8 -or $null -eq $folderItem) { return }
  $folder = $folderItem.GetFolder
  if ($null -eq $folder) { return }

  foreach ($child in $folder.Items()) {
    $name = [string]$child.Name
    if ([string]::IsNullOrWhiteSpace($name)) { continue }
    $nextPath = if ([string]::IsNullOrWhiteSpace($relativePath)) { $name } else { "$relativePath/$name" }

    if ($child.IsFolder) {
      $lower = $name.ToLowerInvariant()
      if ($skipFolders -contains $lower -or $lower.EndsWith('.sdr')) { continue }
      Add-BooksFromFolder $child $nextPath $deviceName $devicePath ($depth + 1)
      continue
    }

    if ($name -match $bookPattern) {
      $ext = [System.IO.Path]::GetExtension($name).TrimStart('.').ToLowerInvariant()
      $modified = $null
      try {
        if ($child.ModifyDate) {
          $modified = ([DateTime]$child.ModifyDate).ToUniversalTime().ToString('o')
        }
      } catch {}

      $rows.Add([PSCustomObject]@{
        deviceName = $deviceName
        devicePath = $devicePath
        name = $name
        path = [string]$child.Path
        relativePath = $nextPath
        fileType = $ext
        size = [int64]$child.Size
        modifiedAt = $modified
      })
    }
  }
}

foreach ($device in $computer.Items()) {
  if (-not $device.IsFolder) { continue }
  $devicePath = [string]$device.Path
  if ($devicePath -match '^[A-Z]:\\\\?$') { continue }

  $deviceName = [string]$device.Name
  $storageItems = @($device.GetFolder.Items() | Where-Object { $_.IsFolder })
  foreach ($storage in $storageItems) {
    $roots = @($storage.GetFolder.Items() | Where-Object { $_.IsFolder -and ($_.Name -in @('documents','Books','books','Digital Editions')) })
    if ($roots.Count -eq 0) { $roots = @($storage) }
    foreach ($root in $roots) {
      Add-BooksFromFolder $root '' $deviceName $devicePath 0
    }
  }
}

$rows | ConvertTo-Json -Depth 4
`;

  try {
    return await runWindowsPowerShellJson<WindowsMtpBookEntry>(script);
  } catch (error) {
    console.error("[usb:list-mtp-books] Error:", error);
    return [];
  }
}

async function getWindowsMtpDeviceSignatures(): Promise<string[]> {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject Shell.Application
$computer = $shell.Namespace(17)
$computer.Items() |
  Where-Object { $_.IsFolder -and ([string]$_.Path -notmatch '^[A-Z]:\\\\?$') } |
  ForEach-Object { [PSCustomObject]@{ name = [string]$_.Name; path = [string]$_.Path } } |
  ConvertTo-Json -Depth 3
`;

  try {
    return (await runWindowsPowerShellJson<{ name: string; path: string }>(script))
      .map((device) => `${device.name}:${device.path}`)
      .sort();
  } catch {
    return [];
  }
}

export async function getWindowsMtpEreaderDevices(): Promise<WindowsMtpDeviceEntry[]> {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject Shell.Application
$computer = $shell.Namespace(17)
$rows = New-Object System.Collections.Generic.List[object]

foreach ($device in $computer.Items()) {
  if (-not $device.IsFolder) { continue }
  $devicePath = [string]$device.Path
  if ($devicePath -match '^[A-Z]:\\\\?$') { continue }

  $deviceName = [string]$device.Name
  foreach ($storage in @($device.GetFolder.Items() | Where-Object { $_.IsFolder })) {
    $names = @{}
    foreach ($child in @($storage.GetFolder.Items())) {
      $names[[string]$child.Name.ToLowerInvariant()] = $true
    }

    $hasKindleShape = $names.ContainsKey('documents') -and ($names.ContainsKey('system') -or $names.ContainsKey('audible') -or $names.ContainsKey('fonts'))
    $hasKoboShape = $names.ContainsKey('.kobo') -or $names.ContainsKey('digital editions')
    if (-not $hasKindleShape -and -not $hasKoboShape -and -not $deviceName.ToLowerInvariant().Contains('kindle')) { continue }

    $kind = if ($hasKoboShape) { 'kobo' } elseif ($hasKindleShape -or $deviceName.ToLowerInvariant().Contains('kindle')) { 'kindle' } else { 'ereader' }
    $rows.Add([PSCustomObject]@{
      name = $deviceName
      devicePath = $devicePath
      storageName = [string]$storage.Name
      kind = $kind
    })
  }
}

$rows | ConvertTo-Json -Depth 4
`;

  try {
    return await runWindowsPowerShellJson<WindowsMtpDeviceEntry>(script);
  } catch (error) {
    console.error("[kindle:list-mtp-devices] Error:", error);
    return [];
  }
}

async function getUsbDeviceSignature(): Promise<string> {
  await ensureLinuxMtpEreadersMounted();
  const filesystemDevices = scanUsbDevices()
    .map((device) => `${device.id}:${device.rootPath}`)
    .sort();
  const mtpDevices = await getWindowsMtpDeviceSignatures();
  return [...filesystemDevices, ...mtpDevices].join("|");
}

function buildWindowsMtpBookRecord(entry: WindowsMtpBookEntry, index: number): DocumentRecord {
  const inferred = parseTitleAndAuthorFromFileName(entry.name);
  const timestamp = entry.modifiedAt || new Date().toISOString();
  const fileHash = `mtp:${crypto
    .createHash("sha1")
    .update(`${entry.devicePath}|${entry.path}|${entry.name}`)
    .digest("hex")}`;

  return {
    id: -10_000 - index,
    title: inferred.title,
    filePath: entry.path,
    fileHash,
    fileName: entry.name,
    folderPath: `${entry.deviceName}/${path.dirname(entry.relativePath).replace(/\\/g, "/")}`,
    fileMtime: Date.parse(timestamp) || null,
    currentPage: 1,
    currentZoom: null,
    currentScroll: null,
    annotations: null,
    thumbnailPath: null,
    numPages: 0,
    createdAt: timestamp,
    lastOpenedAt: timestamp,
    isSynced: 0,
    category: entry.deviceName,
    isFavorite: 0,
    rating: 0,
    notes: null,
    author: inferred.author,
    description: null,
    isbn: null,
    publisher: null,
    publishDate: null,
    language: null,
    identifier: null,
    asin: null,
    subject: null,
    series: null,
    seriesIndex: null,
    authorSort: null,
    titleSort: null,
    fileSize: entry.size || 0,
    processingStatus: "completed",
    fileType: entry.fileType as DocumentRecord["fileType"],
    importedAt: timestamp,
    updatedAt: timestamp,
  };
}

export function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

export async function copyWindowsMtpBookToTemp(itemPath: string): Promise<string | null> {
  if (process.platform !== "win32" || !itemPath.startsWith("::")) {
    return null;
  }

  const safeItemPath = escapePowerShellSingleQuoted(itemPath);
  const tempDir = path.join(app.getPath("temp"), "lyceum-mtp-books");
  fs.mkdirSync(tempDir, { recursive: true });
  const safeTempDir = escapePowerShellSingleQuoted(tempDir);
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$targetPath = '${safeItemPath}'
$destination = '${safeTempDir}'
$shell = New-Object -ComObject Shell.Application
$computer = $shell.Namespace(17)
$found = $null

function Find-ItemByPath($folderItem, [string]$needle, [int]$depth) {
  if ($depth -gt 10 -or $null -eq $folderItem -or $script:found) { return }
  if ([string]$folderItem.Path -eq $needle) {
    $script:found = $folderItem
    return
  }

  if (-not $folderItem.IsFolder) { return }
  $folder = $folderItem.GetFolder
  if ($null -eq $folder) { return }

  foreach ($child in $folder.Items()) {
    if ([string]$child.Path -eq $needle) {
      $script:found = $child
      return
    }

    if ($child.IsFolder) {
      Find-ItemByPath $child $needle ($depth + 1)
      if ($script:found) { return }
    }
  }
}

foreach ($device in $computer.Items()) {
  if ($device.IsFolder) {
    Find-ItemByPath $device $targetPath 0
    if ($found) { break }
  }
}

if ($null -eq $found) {
  [PSCustomObject]@{ success = $false; error = 'Arquivo não encontrado no dispositivo' } | ConvertTo-Json -Depth 3
  exit
}

$destFolder = $shell.Namespace($destination)
$destFile = Join-Path $destination $found.Name
if (Test-Path -LiteralPath $destFile) { Remove-Item -LiteralPath $destFile -Force }
$destFolder.CopyHere($found, 16)

for ($i = 0; $i -lt 120; $i++) {
  if (Test-Path -LiteralPath $destFile) {
    [PSCustomObject]@{ success = $true; filePath = $destFile } | ConvertTo-Json -Depth 3
    exit
  }
  Start-Sleep -Milliseconds 250
}

[PSCustomObject]@{ success = $false; error = 'Tempo esgotado ao copiar do dispositivo' } | ConvertTo-Json -Depth 3
`;

  try {
    const result = (await runWindowsPowerShellJson<{ success: boolean; filePath?: string; error?: string }>(script))[0];
    if (result?.success && result.filePath) {
      return result.filePath;
    }
    console.error("[usb:copy-mtp-book] Error:", result?.error);
    return null;
  } catch (error) {
    console.error("[usb:copy-mtp-book] Error:", error);
    return null;
  }
}

interface UsbBookDetailsCacheEntry {
  details: KindleBookDetails;
  thumbnailPath?: string;
}

const USB_KINDLE_TYPES = new Set(["kfx", "azw3", "azw", "mobi", "prc"]);
const USB_DETAILS_CACHE_FILE = () => path.join(app.getPath("userData"), "usb-book-details.json");
let usbDetailsCache: Map<string, UsbBookDetailsCacheEntry> | null = null;
let usbDetailsCacheSaveTimer: NodeJS.Timeout | null = null;

export function getUsbDetailsCache(): Map<string, UsbBookDetailsCacheEntry> {
  if (usbDetailsCache) return usbDetailsCache;
  try {
    const raw = JSON.parse(fs.readFileSync(USB_DETAILS_CACHE_FILE(), "utf8")) as Record<string, UsbBookDetailsCacheEntry>;
    usbDetailsCache = new Map(Object.entries(raw));
  } catch {
    usbDetailsCache = new Map();
  }
  return usbDetailsCache;
}

function scheduleUsbDetailsCacheSave() {
  if (usbDetailsCacheSaveTimer) clearTimeout(usbDetailsCacheSaveTimer);
  usbDetailsCacheSaveTimer = setTimeout(() => {
    usbDetailsCacheSaveTimer = null;
    try {
      const entries = Array.from(getUsbDetailsCache().entries()).slice(-2000);
      fs.writeFileSync(USB_DETAILS_CACHE_FILE(), JSON.stringify(Object.fromEntries(entries)));
    } catch (error) {
      console.warn("[usb] Nao foi possivel salvar o cache de metadados:", error);
    }
  }, 1000);
}

const detailsKey = (filePath: string, stats: fs.Stats) =>
  crypto.createHash("sha256").update(`usb-book|${filePath}|${stats.mtimeMs}|${stats.size}`).digest("hex");

/**
 * Title, author and cover of a book on a device. Keyed by path + mtime + size,
 * so each book is read once (reading over MTP is slow) and re-read only when
 * the file changes. Thumbnails live in THUMBNAILS_DIR to be served by thumb://.
 */
async function getUsbBookDetails(
  filePath: string,
  fileType: string,
  stats: fs.Stats,
  device: UsbDeviceInfo,
): Promise<UsbBookDetailsCacheEntry> {
  const key = detailsKey(filePath, stats);
  const cache = getUsbDetailsCache();
  const cached = cache.get(key);
  if (cached && (!cached.thumbnailPath || fs.existsSync(cached.thumbnailPath))) return cached;

  let entry: UsbBookDetailsCacheEntry = { details: {} };
  try {
    if (USB_KINDLE_TYPES.has(fileType)) {
      const result = await inspectKindleBookInWorker({
        filePath,
        fileType,
        thumbnailPath: path.join(THUMBNAILS_DIR(), `${key}-thumb.webp`),
        deviceRoot: device.rootPath,
      });
      if (result.error) console.warn(`[usb] ${path.basename(filePath)}: ${result.error}`);
      entry = { details: result.details, thumbnailPath: result.thumbnailPath };
    } else if (fileType === "pdf" || fileType === "epub" || fileType === "cbz") {
      const thumbnailPath = await generateThumbnailInWorker(filePath, key, {
        thumbnailsDir: THUMBNAILS_DIR(),
        fileType: fileType as BookFileType,
        logPrefix: "[usb]",
      });
      entry = { details: {}, thumbnailPath: thumbnailPath || undefined };
    }
  } catch (error) {
    console.warn(`[usb] Falha ao ler ${path.basename(filePath)}:`, error);
  }
  cache.set(key, entry);
  scheduleUsbDetailsCacheSave();
  return entry;
}

async function buildUsbBookRecord(
  filePath: string,
  device: UsbDeviceInfo,
  index: number,
): Promise<DocumentRecord> {
  const stats = fs.statSync(filePath);
  const fileType = getUsbBookFileType(filePath) || "pdf";
  const inferred = parseTitleAndAuthorFromFileName(
    path.join(path.dirname(filePath), stripKindleFileNameSuffix(path.basename(filePath, path.extname(filePath))) + path.extname(filePath)),
  );
  const sidecar = getUsbBookSidecarMetadata(filePath);
  const embedded = await getUsbBookDetails(filePath, fileType, stats, device);
  const fileHash = `usb:${crypto
    .createHash("sha1")
    .update(`${device.id}|${filePath}|${stats.mtimeMs}|${stats.size}`)
    .digest("hex")}`;

  const details = embedded.details;
  let title = details.title || sidecar.title || inferred.title;
  let author = details.author || sidecar.author || inferred.author;
  let publisher: string | null = details.publisher || null;
  let publishDate: string | null = details.publishDate || null;
  let numPages = 0;

  if (fileType === "pdf") {
    const inspected = await inspectBookFile({ filePath, fileType: "pdf", includeMetadata: true });
    const metadata = inspected.metadata as Awaited<ReturnType<typeof extractMetadataMainThread>> | undefined;
    title = metadata?.title || title;
    author = metadata?.author || author;
    publisher = metadata?.producer || null;
    publishDate = metadata?.creationDate || null;
    numPages = inspected.numPages || 1;
  } else if (fileType === "epub") {
    const inspected = await inspectBookFile({ filePath, fileType: "epub", includeMetadata: true });
    const metadata = inspected.metadata as Awaited<ReturnType<typeof extractEpubMetadataMainThread>> | undefined;
    title = metadata?.title || title;
    author = metadata?.author || author;
    publisher = metadata?.producer || null;
    publishDate = metadata?.creationDate || null;
    numPages = inspected.numPages || 1;
  }

  const timestamp = new Date(stats.mtimeMs).toISOString();

  return {
    id: -1 - index,
    title,
    filePath,
    fileHash,
    fileName: path.basename(filePath),
    folderPath: path.dirname(filePath),
    fileMtime: Math.round(stats.mtimeMs),
    currentPage: 1,
    currentZoom: null,
    currentScroll: null,
    annotations: null,
    thumbnailPath: embedded.thumbnailPath || null,
    numPages,
    createdAt: timestamp,
    lastOpenedAt: timestamp,
    isSynced: 0,
    category: device.name,
    isFavorite: 0,
    rating: 0,
    notes: null,
    author,
    description: details.description || null,
    isbn: details.isbn || null,
    publisher,
    publishDate,
    language: details.language || null,
    identifier: null,
    asin: details.asin || null,
    subject: details.subject || null,
    series: null,
    seriesIndex: null,
    authorSort: null,
    titleSort: null,
    fileSize: stats.size,
    processingStatus: "completed",
    fileType: fileType as DocumentRecord["fileType"],
    importedAt: timestamp,
    updatedAt: timestamp,
  };
}

/** Everything found on the devices plugged in, read once and kept until something changes. */
interface UsbShelf {
  /** Paths found, to tell whether a new look found something else. */
  paths: string;
  total: number;
  devices: Array<Pick<LibraryDevice, "id" | "sendId" | "storage"> & { bookCount: number }>;
  records: Promise<DocumentRecord[]>;
  readAt: number;
}

const SHELF_FRESH_MS = 30_000;
let shelf: Promise<UsbShelf> | null = null;
let lookingAgain = false;
/** Books already read, by path, time and size: a new look only reads what changed. */
let knownRecords = new Map<string, DocumentRecord>();
let recordsByHash = new Map<string, DocumentRecord>();
/** The device each book is on, by the hash of the book. */
let deviceOfBook = new Map<string, string>();

async function recordOf(filePath: string, device: UsbDeviceInfo, index: number): Promise<[string, DocumentRecord] | null> {
  try {
    const stats = await fs.promises.stat(filePath);
    const key = `${filePath}|${stats.mtimeMs}|${stats.size}`;
    const known = knownRecords.get(key);
    return [key, known ? { ...known, id: -1 - index } : await buildUsbBookRecord(filePath, device, index)];
  } catch (error) {
    console.warn(`[usb] ${path.basename(filePath)}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** An MTP device on Windows, by the path that has its serial number. */
export const windowsMtpDeviceId = (devicePath: string) => deviceIdFrom(`mtp:${devicePath}`);
export const windowsMtpSendId = (device: { devicePath: string; storageName: string }) =>
  `mtp:${crypto.createHash("sha1").update(`${device.devicePath}|${device.storageName}`).digest("hex")}`;

function storageOf(rootPath: string): LibraryDevice["storage"] {
  try {
    const { bsize, blocks, bavail } = fs.statfsSync(rootPath);
    return blocks > 0 ? { free: bavail * bsize, total: blocks * bsize } : null;
  } catch {
    return null;
  }
}

async function readShelf(): Promise<UsbShelf> {
  await ensureLinuxMtpEreadersMounted();
  const allEntries = await getWindowsMtpBooks();
  const readers = process.platform === "win32" ? await getWindowsMtpEreaderDevices() : [];
  const mounted = scanUsbDevices();
  const files = Array.from(new Map(mounted.flatMap((device) =>
    getUsbBookSearchRoots(device)
      .flatMap((root) => collectUsbBookFiles(root))
      .map((filePath) => [path.resolve(filePath).toLowerCase(), { filePath, device }] as const),
  )).values());

  const mtp = withoutForgotten([...new Map([
    ...allEntries.map((entry) => ({ devicePath: entry.devicePath, name: entry.deviceName, kind: "ereader" as ReaderKind, sendId: null as string | null })),
    ...readers.map((device) => ({ devicePath: device.devicePath, name: device.name, kind: device.kind, sendId: windowsMtpSendId(device) })),
  ].map((device) => [device.devicePath, { ...device, id: windowsMtpDeviceId(device.devicePath) }])).values()], "mtp");
  for (const device of mtp) rememberDevice(device.id, device.kind, device.name);
  const mtpIds = new Set(mtp.map((device) => device.id));
  const mtpEntries = allEntries.filter((entry) => mtpIds.has(windowsMtpDeviceId(entry.devicePath)));

  const devices = [
    ...mounted.map((device) => ({ id: device.id, sendId: `fs:${device.id}`, bookCount: files.filter((file) => file.device.id === device.id).length, storage: storageOf(device.rootPath) })),
    ...mtp.map((device) => ({ id: device.id, sendId: device.sendId, bookCount: mtpEntries.filter((entry) => windowsMtpDeviceId(entry.devicePath) === device.id).length, storage: null })),
  ];

  const records = Promise.all(files.map(async ({ filePath, device }, index) => ({ device, entry: await recordOf(filePath, device, index) }))).then((found) => {
    const read = found.flatMap(({ device, entry }) => (entry ? [{ deviceId: device.id, key: entry[0], record: entry[1] }] : []));
    knownRecords = new Map(read.map(({ key, record }) => [key, record]));
    const all = [...read, ...mtpEntries.map((entry, index) => ({ deviceId: windowsMtpDeviceId(entry.devicePath), record: buildWindowsMtpBookRecord(entry, index) }))];
    recordsByHash = new Map(all.map(({ record }) => [record.fileHash, record]));
    deviceOfBook = new Map(all.map(({ deviceId, record }) => [record.fileHash, deviceId]));
    for (const { id, bookCount } of devices) {
      const books = all.filter((book) => book.deviceId === id).map(({ record }) => record);
      // Unplugged halfway: what was remembered is better than half of it.
      if (books.length === bookCount) keepBooks(id, books);
    }
    return all.map(({ record }) => record);
  });
  return {
    paths: [...files.map(({ filePath }) => filePath), ...mtpEntries.map((entry) => entry.path)].sort().join("|"),
    total: files.length + mtpEntries.length,
    devices,
    records,
    readAt: Date.now(),
  };
}

/** Every device the library knows: the plugged ones first, as they are now. */
export async function listDevices(): Promise<LibraryDevice[]> {
  const { devices } = await currentShelf();
  const plugged = new Map(devices.map((device) => [device.id, device]));
  return knownDevices()
    .map((device): LibraryDevice => {
      const now = plugged.get(device.id);
      return { ...device, link: "usb", sendId: now?.sendId ?? null, connected: Boolean(now), bookCount: now?.bookCount ?? device.bookCount, storage: now?.storage ?? null };
    })
    .sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
}

/** What is on the devices, at once; an old answer is checked in the background. */
async function currentShelf(): Promise<UsbShelf> {
  if (!shelf) {
    const reading = readShelf();
    shelf = reading;
    reading.catch(() => { if (shelf === reading) shelf = null; });
  }
  const asked = shelf;
  const current = await asked;
  if (!lookingAgain && shelf === asked && Date.now() - current.readAt > SHELF_FRESH_MS) {
    lookingAgain = true;
    void readShelf().then(async (next) => {
      await next.records;
      // Something was sent or taken meanwhile: that look is newer than this one.
      if (shelf !== asked) return;
      shelf = Promise.resolve(next);
      if (next.paths !== current.paths) sendToMainWindow("usb:devices-updated");
    }).catch(() => undefined).finally(() => { lookingAgain = false; });
  }
  return current;
}

/** The books of the devices changed: look again, and say so to the library. */
export function announceUsbChange() {
  shelf = null;
  sendToMainWindow("usb:devices-updated");
}

/** Only what is said of the devices changed; their books are as they were. */
export const announceDevices = () => sendToMainWindow("usb:devices-updated");

/** Books just written, as they are now, by path. Their time and size may say nothing changed. */
export async function rereadUsbBooks(paths: readonly string[]): Promise<Map<string, DocumentRecord>> {
  if (paths.length === 0) return new Map();
  for (const filePath of paths) {
    for (const key of knownRecords.keys()) if (key.startsWith(`${filePath}|`)) knownRecords.delete(key);
    const stats = await fs.promises.stat(filePath).catch(() => null);
    if (stats) getUsbDetailsCache().delete(detailsKey(filePath, stats));
  }
  shelf = null;
  const wanted = new Set(paths);
  const books = await (await currentShelf()).records;
  return new Map(books.filter((book) => wanted.has(book.filePath)).map((book) => [book.filePath, book]));
}

/** A book of a device, by the hash the library shows it with. */
export function getUsbBook(fileHash: string): DocumentRecord | undefined {
  return recordsByHash.get(fileHash);
}

/** Forgives accents and typing mistakes, like the search of the library. */
export function searchUsbBooks(books: DocumentRecord[], search: string): DocumentRecord[] {
  const tokens = tokenizeSearchQuery(search);
  if (tokens.length === 0) return books;
  return books.filter((book) => fuzzyScore(tokens, [
    { value: book.title, weight: 3 },
    { value: book.author, weight: 2 },
    { value: book.series },
    { value: book.fileName },
    { value: book.publisher },
  ]) > 0);
}

export async function listUsbBooks(query: UsbBookListQuery = {}): Promise<LibraryListResult> {
  const limit = Math.min(Math.max(query.limit ?? 80, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);
  const ofAccount = query.deviceId ? accountShelfBooks(query.deviceId) : undefined;
  const current = await currentShelf();
  const anyType = !query.fileType || query.fileType === "all";
  const search = (query.search || "").trim();
  const device = query.deviceId ? current.devices.find(({ id }) => id === query.deviceId) : undefined;
  // How many there are is known before the books are read.
  if (query.countOnly && anyType && !search && !query.deviceId) {
    return { items: [], total: current.total, limit, offset, hasMore: false };
  }

  let books: DocumentRecord[];
  if (ofAccount) books = ofAccount;
  else if (!query.deviceId) books = [...await current.records, ...(search ? allAccountBooks() : [])];
  else if (device) books = (await current.records).filter((book) => deviceOfBook.get(book.fileHash) === device.id);
  else books = lastBooks(query.deviceId);
  const ofType = books.filter((book) => anyType || book.fileType === query.fileType);
  const filtered = searchUsbBooks(ofType, search);
  if (query.countOnly) return { items: [], total: filtered.length, limit, offset, hasMore: false };

  const sort = query.sort || "recent_desc";
  const sorted = [...filtered].sort((a, b) => {
    const titleCompare = a.title.localeCompare(b.title, "pt-BR", { sensitivity: "base" });
    if (sort === "title_desc") return -titleCompare;
    if (sort === "recent_desc") return (b.fileMtime || 0) - (a.fileMtime || 0);
    if (sort === "recent_asc") return (a.fileMtime || 0) - (b.fileMtime || 0);
    if (sort === "pages_desc") return (b.numPages || 0) - (a.numPages || 0) || titleCompare;
    if (sort === "pages_asc") return (a.numPages || 0) - (b.numPages || 0) || titleCompare;
    if (sort === "size_desc") return (b.fileSize || 0) - (a.fileSize || 0) || titleCompare;
    if (sort === "size_asc") return (a.fileSize || 0) - (b.fileSize || 0) || titleCompare;
    return titleCompare;
  });
  const items = sorted.slice(offset, offset + limit);
  return { items, total: sorted.length, limit, offset, hasMore: offset + items.length < sorted.length };
}

/** Records the current device set so the watcher does not report it again. */
export async function refreshUsbDeviceSignature() {
  lastUsbDeviceSignature = await getUsbDeviceSignature();
}

export function setupUsbDeviceWatcher() {
  let checking = false;
  const emitIfChanged = async () => {
    if (checking) return;
    checking = true;

    const signature = await getUsbDeviceSignature();

    if (signature !== lastUsbDeviceSignature) {
      lastUsbDeviceSignature = signature;
      announceUsbChange();
    }

    checking = false;
  };

  void emitIfChanged();
  if (usbDeviceWatcher) {
    clearInterval(usbDeviceWatcher);
  }
  usbDeviceWatcher = setInterval(() => void emitIfChanged(), USB_SCAN_INTERVAL_MS);
}

interface UsbDeviceInfo {
  id: string;
  name: string;
  rootPath: string;
  kind: ReaderKind;
}

export interface UsbBookListQuery {
  /** Only the books of this device; when it is not plugged in, the last ones it had. */
  deviceId?: string;
  search?: string;
  fileType?: "all" | "pdf" | "epub";
  sort?: "title" | "recent" | "pages" | "size" | "title_asc" | "title_desc" | "recent_desc" | "recent_asc" | "pages_desc" | "pages_asc" | "size_desc" | "size_asc";
  limit?: number;
  offset?: number;
  countOnly?: boolean;
}

interface WindowsMtpBookEntry {
  deviceName: string;
  devicePath: string;
  name: string;
  path: string;
  relativePath: string;
  fileType: string;
  size: number;
  modifiedAt: string | null;
}

interface WindowsMtpDeviceEntry {
  name: string;
  devicePath: string;
  storageName: string;
  kind: "kindle" | "kobo" | "ereader";
}

let pluggedIds = new Set<string>();
let usbDeviceWatcher: NodeJS.Timeout | null = null;
let lastUsbDeviceSignature = "";
