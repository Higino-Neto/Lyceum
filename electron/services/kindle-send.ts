/**
 * Sending books to a Kindle (or another e-reader): over USB/MTP, converting
 * to AZW3 with real page numbers when needed, or by Send-to-Kindle e-mail.
 */
import path from "node:path";
import { getDocumentByHash } from "../local-database";
import {
  convertViaLyceumInWorker,
  hashFile,
  validateAzw3InWorker,
  buildApnxInWorker,
  inspectKindleBookInWorker,
  writeBookMetadataInWorker,
} from "../workers/processingClient";
import { KindleEmailError, toKindleSendError, KindleEmailService } from "./kindle-email";
import type { EditableBookMetadata } from "../../src/lib/lyceum/metadata/fileMetadata";
import { copyFileToVolume, ensureLinuxMtpEreadersMounted } from "./linux-mtp";
import { sendToMainWindow } from "../app/main-window";
import crypto from "crypto";
import fs from "fs";
import type { BookFormat, LyceumConversionOptions } from "../../src/lib/lyceum";
import {
  EMAIL_COMPRESSED_IMAGES,
  planEmailBook,
  planUsbBook,
  type KindleSendError,
  type KindleSendErrorCode,
  type KindleSendStage,
} from "../../src/features/kindle/kindleSendPlan";
import electron from "electron";
import {
  announceUsbChange,
  copyWindowsMtpBookToTemp,
  escapePowerShellSingleQuoted,
  getWindowsMtpEreaderDevices,
  runWindowsPowerShellJson,
  scanUsbDevices,
  windowsMtpDeviceId,
  windowsMtpSendId,
} from "./usb-devices";
import { isForgotten, rememberDevice } from "./known-devices";
import { getLyceumPackageRoot, loadLyceumConversionModule } from "./conversion-service";
import { getUniquePathInDir, isPathWithin, safeReadDir } from "./file-service";

const { app, shell } = electron;
const LYCEUM_KINDLE_AZW3_PROFILE = "kf8-tbs-20260627";

export async function listKindleSendDevices(): Promise<KindleSendDevice[]> {
  await ensureLinuxMtpEreadersMounted();
  const fsDevices = scanUsbDevices().map((device) => ({
    id: `fs:${device.id}`,
    name: device.name,
    kind: device.kind,
    isMtp: false,
    rootPath: device.rootPath,
    destinationLabel: path.join(device.rootPath, ...booksFolderOf(device)),
  } satisfies KindleSendDevice));

  const mtpDevices = (await getWindowsMtpEreaderDevices())
    .filter((device) => !isForgotten(windowsMtpDeviceId(device.devicePath)))
    .map((device) => ({
      id: windowsMtpSendId(device),
      name: rememberDevice(windowsMtpDeviceId(device.devicePath), device.kind, device.name).name,
      kind: device.kind,
      isMtp: true,
      devicePath: device.devicePath,
      storageName: device.storageName,
      destinationLabel: `${device.name}/${device.storageName}/${booksFolderOf(device).join("/")}`,
    } satisfies KindleSendDevice));

  return [...mtpDevices, ...fsDevices];
}

/** Where the device keeps books: a Kindle only looks inside "documents". */
export function booksFolderOf(device: { kind: KindleSendDevice["kind"]; rootPath?: string }): string[] {
  if (device.kind === "kindle") return ["documents", "Downloads"];
  const there = device.rootPath ? safeReadDir(device.rootPath).filter((item) => item.isDirectory()).map((item) => item.name) : [];
  return [there.find((name) => name.toLowerCase() === "books") ?? "Books"];
}

function sanitizeKindleFileName(value: string, fallback = "Lyceum Book"): string {
  const clean = value
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const safe = clean || fallback;
  return safe.length > 120 ? safe.slice(0, 120).trim() : safe;
}

function kindleAuthorFolder(author?: string | null): string {
  return sanitizeKindleFileName(author || "Autores desconhecidos", "Autores desconhecidos");
}

function getKindleDestinationParts(options: Pick<KindleSendOptions, "destination" | "organizeByAuthor">, device: KindleSendDevice, author?: string | null): string[] {
  const base = (options.destination || booksFolderOf(device).join("/"))
    .replace(/^[/\\]+/, "")
    .split(/[\\/]+/)
    .map((part) => sanitizeKindleFileName(part))
    .filter(Boolean);

  const parts = base.length > 0 ? base : booksFolderOf(device);
  if (options.organizeByAuthor) {
    parts.push(kindleAuthorFolder(author));
  }

  return parts;
}

function createKindleOutputName(book: KindleSendBookInput, targetFormat: BookFormat): string {
  const baseTitle = sanitizeKindleFileName(
    book.title || book.fileName || path.basename(book.filePath, path.extname(book.filePath)),
  );
  const author = book.author ? sanitizeKindleFileName(book.author) : "";
  const stem = author ? `${author} - ${baseTitle}` : baseTitle;
  return `${sanitizeKindleFileName(stem)}.${targetFormat}`;
}

function appendKindleOutputSuffix(fileName: string, suffix: string): string {
  const ext = path.extname(fileName);
  const baseName = path.basename(fileName, ext);
  return sanitizeKindleFileName(`${baseName} ${suffix}`) + ext;
}

async function prepareKindleTransferFile(
  book: KindleSendBookInput,
  device: KindleSendDevice,
  options: KindleSendOptions,
  onProgress?: KindleSendProgress,
  signal?: AbortSignal,
): Promise<{
  success: boolean;
  filePath?: string;
  fileName?: string;
  converted?: boolean;
  sourceFormat?: BookFormat;
  error?: KindleSendError;
  /** APNX sidecar to copy into "<book>.sdr/" on the device. */
  apnxPath?: string;
  pageCount?: number;
  /** Staging folder to delete once the copy is confirmed. */
  tempDir?: string;
}> {
  const {
    inferBookFormatFromPath,
  } = await loadLyceumConversionModule();
  const localPath = book.filePath.startsWith("::")
    ? await copyWindowsMtpBookToTemp(book.filePath)
    : book.filePath;

  if (!localPath || !fs.existsSync(localPath)) {
    return { success: false, error: { code: "source-missing" } };
  }

  const sourceFormat = inferBookFormatFromPath(localPath) || book.fileType || null;
  if (!sourceFormat) {
    return { success: false, error: { code: "unsupported-format" } };
  }

  const plan = planUsbBook(sourceFormat, { convertToAzw3: Boolean(options.convertToAzw3), device: device.kind });
  if (plan.action === "unsupported") {
    return {
      success: false,
      error: { code: plan.reason, params: { format: sourceFormat.toUpperCase() } },
      sourceFormat,
    };
  }

  if (plan.action === "copy") {
    if (sourceFormat === "azw3" && device.kind === "kindle") {
      onProgress?.(0.2, "validating");
      const validation = await validateAzw3InWorker(localPath);
      if (!validation.valid) {
        return {
          success: false,
          error: { code: "invalid-azw3", detail: validation.errors.join("; ") },
          sourceFormat,
        };
      }
    }

    onProgress?.(0.5, "pageNumbers");
    const apnx = device.kind === "kindle" ? await buildDirectCopyApnx(localPath, sourceFormat, book, options) : {};
    return {
      success: true,
      filePath: localPath,
      fileName: createKindleOutputName(book, sourceFormat),
      converted: false,
      sourceFormat,
      ...apnx,
    };
  }

  const { fileHash: sourceHash } = await hashFile(localPath);
  const tempDir = path.join(app.getPath("temp"), "lyceum-kindle-send", sourceHash);
  fs.mkdirSync(tempDir, { recursive: true });

  const kindleIdentity = `LYCEUM-${sourceHash.slice(0, 12)}-${LYCEUM_KINDLE_AZW3_PROFILE}`;
  const outputName = plan.target === "azw3"
    ? appendKindleOutputSuffix(createKindleOutputName(book, "azw3"), `[${LYCEUM_KINDLE_AZW3_PROFILE}-${sourceHash.slice(0, 8)}]`)
    : createKindleOutputName(book, plan.target);
  const outputPath = getUniquePathInDir(tempDir, outputName);
  const title = path.basename(book.title || book.fileName || localPath, path.extname(book.title || book.fileName || localPath));

  onProgress?.(0.05, "converting");
  try {
    await convertViaLyceumInWorker({
      sourcePath: localPath,
      sourceFormat,
      targetFormat: plan.target,
      packageRoot: getLyceumPackageRoot(`kindle-${sourceHash}`),
      outputPath,
      metadata: options.preserveMetadata === false
        ? {
            title,
            identifier: kindleIdentity,
            asin: kindleIdentity,
          }
        : {
            title,
            author: book.author || undefined,
            // Never default: the book's own language (from its OPF) must win
            // over a guess, or a French book is tagged Portuguese on the Kindle.
            language: book.language || undefined,
            publisher: book.publisher || undefined,
            description: book.description || undefined,
            publishDate: book.publishDate || undefined,
            identifier: book.identifier || kindleIdentity,
            asin: kindleIdentity,
            subject: book.subject || undefined,
            series: book.series || undefined,
            seriesIndex: book.seriesIndex || undefined,
            authorSort: book.authorSort || undefined,
            titleSort: book.titleSort || undefined,
          },
      pdfImageTempDir: sourceFormat === "pdf"
        ? path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", `kindle-${sourceHash}`)
        : undefined,
      conversionOptions: {
        ...options.conversionOptions,
        // The pages the book marks, if any: whether they are used is decided once its text is known.
        pageNumbers: options.pageNumbers === "off" ? "off" : "auto",
        printPageCount: book.printPageCount || undefined,
        charsPerPage: options.charsPerPage ?? options.conversionOptions?.charsPerPage,
      },
    }, {
      signal,
      onProgress: onProgress
        ? (progress, message) => onProgress(0.05 + Math.min(1, Math.max(0, progress)) * 0.75, "converting", message)
        : undefined,
    });
  } catch (error) {
    await removeKindleTempDir(tempDir);
    return { success: false, error: kindleErrorFromException(error, signal), sourceFormat };
  }

  // The AZW3 exporter writes "<name>.apnx" next to the book when it has pages.
  const pages = device.kind === "kindle" && plan.target === "azw3"
    ? await sensiblePages(outputPath, `${outputPath.replace(/\.[^./\\]+$/, "")}.apnx`, `${outputPath}.estimate.apnx`, book, options)
    : {};

  return {
    success: true,
    filePath: outputPath,
    fileName: outputName,
    converted: true,
    sourceFormat,
    tempDir,
    ...pages,
  };
}

/** Page count stored in an APNX file (u16 right after the content header). */
function readApnxPageCount(apnxPath: string): number | undefined {
  try {
    const data = fs.readFileSync(apnxPath);
    const contentLength = data.readUInt32BE(8);
    return data.readUInt16BE(12 + contentLength + 4);
  } catch {
    return undefined;
  }
}

/**
 * The page numbers a book goes with: the ones it has (`marked`) when they make
 * sense and are wanted, or an estimate written at `estimatePath`.
 */
async function sensiblePages(
  bookPath: string,
  marked: string,
  estimatePath: string,
  book: KindleSendBookInput,
  options: KindleSendOptions,
): Promise<{ apnxPath?: string; pageCount?: number }> {
  if (options.pageNumbers === "off") return {};
  const markedPages = fs.existsSync(marked) ? readApnxPageCount(marked) : undefined;
  fs.mkdirSync(path.dirname(estimatePath), { recursive: true });
  const result = await buildApnxInWorker({
    filePath: bookPath,
    outputPath: estimatePath,
    pageNumbers: options.pageNumbers || "estimate",
    printPageCount: book.printPageCount || undefined,
    markedPages,
    charsPerPage: options.charsPerPage,
  });
  if (result.written && result.apnxPath) return { apnxPath: result.apnxPath, pageCount: result.pageCount };
  if (markedPages) return { apnxPath: marked, pageCount: markedPages };
  if (result.reason && result.reason !== "disabled") console.warn("[kindle] APNX nao gerado:", result.reason);
  return {};
}

/** MOBI/AZW3 files copied as they are; an APNX beside the file is what they are marked with. */
async function buildDirectCopyApnx(
  localPath: string,
  sourceFormat: BookFormat,
  book: KindleSendBookInput,
  options: KindleSendOptions,
): Promise<{ apnxPath?: string; pageCount?: number }> {
  if (options.pageNumbers === "off" || !["azw3", "azw", "mobi", "prc"].includes(sourceFormat)) return {};
  const { fileHash } = await hashFile(localPath);
  return sensiblePages(
    localPath,
    `${localPath.replace(/\.[^./\\]+$/, "")}.apnx`,
    path.join(app.getPath("temp"), "lyceum-kindle-apnx", fileHash, "book.apnx"),
    book,
    options,
  );
}

const KINDLE_LIBRARY_THUMB_TYPES = new Set(["azw3", "azw", "mobi", "prc"]);

/**
 * Sideloaded books typed EBOK get a blank 60x40 placeholder in the Kindle
 * library: the device expects to download the cover from Amazon. Writing our
 * own system/thumbnails/thumbnail_<ASIN>_<TYPE>_portrait.jpg shows the real
 * cover (the book's embedded cover, falling back to the Lyceum cover).
 */
export async function copyKindleLibraryThumbnail(
  bookPath: string,
  fileHash: string,
  device: KindleSendDevice,
): Promise<boolean> {
  if (device.kind !== "kindle") return false;
  const fileType = path.extname(bookPath).slice(1).toLowerCase();
  if (!KINDLE_LIBRARY_THUMB_TYPES.has(fileType)) return false;
  const lyceumCover = getDocumentByHash(fileHash)?.thumbnailPath || undefined;
  const tempDir = path.join(app.getPath("temp"), "lyceum-kindle-thumbs");
  fs.mkdirSync(tempDir, { recursive: true });
  const result = await inspectKindleBookInWorker({
    filePath: bookPath,
    fileType,
    thumbnailPath: path.join(tempDir, `${crypto.randomUUID()}.jpg`),
    thumbnailFormat: "kindle-jpeg",
    fallbackImagePath: lyceumCover,
  });
  const asin = result.details.asin;
  if (!result.thumbnailPath || !asin) return false;
  try {
    const name = `thumbnail_${asin}_${result.details.cdeType || "EBOK"}_portrait.jpg`;
    if (device.isMtp) {
      return (await copyFileToMtpKindle(result.thumbnailPath, device, ["system", "thumbnails"], name)).success;
    }
    if (!device.rootPath) return false;
    const dir = path.join(device.rootPath, "system", "thumbnails");
    if (!fs.existsSync(dir)) return false;
    const target = path.join(dir, name);
    // The Kindle may already have written its placeholder: replace it.
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
    await copyFileToVolume(result.thumbnailPath, target);
    return true;
  } finally {
    fs.rmSync(result.thumbnailPath, { force: true });
  }
}

/**
 * Copies an APNX sidecar to "<dir>/<book>.sdr/<book>.apnx", next to the book
 * that was just copied (using its final, possibly de-duplicated, name).
 */
async function copyApnxToKindle(
  apnxPath: string,
  device: KindleSendDevice,
  destinationParts: string[],
  bookOutputName: string,
): Promise<boolean> {
  const baseName = bookOutputName.replace(/\.[^.]+$/, "");
  const sdrParts = [...destinationParts, `${baseName}.sdr`];
  if (device.isMtp) {
    const copied = await copyFileToMtpKindle(apnxPath, device, sdrParts, `${baseName}.apnx`);
    return copied.success;
  }
  if (!device.rootPath) return false;
  const sdrDir = path.join(device.rootPath, ...sdrParts);
  fs.mkdirSync(sdrDir, { recursive: true });
  const target = path.join(sdrDir, `${baseName}.apnx`);
  await copyFileToVolume(apnxPath, target);
  return fs.statSync(target).size === fs.statSync(apnxPath).size;
}

/**
 * Prepares a book for Amazon's Send to Kindle e-mail service, which accepts
 * EPUB and PDF but rejects AZW3/MOBI/KFX. CBZ is converted to PDF (keeps the
 * page images intact). The library metadata is stamped into a temporary copy so
 * the Kindle shows the edited title/author even if the original file could not
 * be updated.
 */
async function prepareKindleEmailFile(
  book: KindleSendBookInput,
  options: { preserveMetadata?: boolean; convertPdfToEpub?: boolean; compressImages?: boolean; conversionOptions?: Pick<LyceumConversionOptions, "engine">; maxBytes: number },
  onProgress?: KindleSendProgress,
  signal?: AbortSignal,
): Promise<{ success: boolean; filePath?: string; fileName?: string; converted?: boolean; outputFormat?: string; error?: KindleSendError; tempDir?: string }> {
  const { inferBookFormatFromPath } = await loadLyceumConversionModule();
  const localPath = book.filePath.startsWith("::") ? await copyWindowsMtpBookToTemp(book.filePath) : book.filePath;
  if (!localPath || !fs.existsSync(localPath)) {
    return { success: false, error: { code: "source-missing" } };
  }
  const sourceFormat = inferBookFormatFromPath(localPath) || book.fileType || null;
  if (!sourceFormat) return { success: false, error: { code: "unsupported-format" } };

  const size = (await fs.promises.stat(localPath)).size;
  const plan = planEmailBook(sourceFormat, size, {
    pdfAsEpub: Boolean(options.convertPdfToEpub),
    compressImages: Boolean(options.compressImages),
    maxBytes: options.maxBytes,
  });
  if (plan.action === "unsupported") {
    return { success: false, error: { code: plan.reason, params: { format: sourceFormat.toUpperCase() } } };
  }
  if (plan.action === "send" && plan.tooLarge) {
    return {
      success: false,
      error: {
        code: "too-large",
        params: { size: Math.round((size / 1024 / 1024) * 10) / 10, limit: Math.round((options.maxBytes / 1024 / 1024) * 10) / 10 },
      },
    };
  }

  const { fileHash: sourceHash } = await hashFile(localPath);
  const tempDir = path.join(app.getPath("temp"), "lyceum-kindle-email", `${sourceHash.slice(0, 16)}-${Date.now()}`);
  await fs.promises.mkdir(tempDir, { recursive: true });
  const outputFormat = plan.action === "convert" ? plan.target : sourceFormat;
  const fileName = createKindleOutputName(book, outputFormat);
  const outputPath = path.join(tempDir, fileName);
  const title = path.basename(book.title || book.fileName || localPath, path.extname(book.title || book.fileName || localPath));
  const metadata: EditableBookMetadata = {
    title,
    author: book.author || undefined,
    language: book.language || undefined,
    publisher: book.publisher || undefined,
    description: book.description || undefined,
    publishDate: book.publishDate || undefined,
    identifier: book.identifier || undefined,
    asin: book.asin || undefined,
    subject: book.subject || undefined,
    series: book.series || undefined,
    seriesIndex: book.seriesIndex || undefined,
    authorSort: book.authorSort || undefined,
    titleSort: book.titleSort || undefined,
  };

  try {
    if (plan.action === "convert") {
      onProgress?.(0.05, "converting");
      await convertViaLyceumInWorker({
        sourcePath: localPath,
        sourceFormat,
        targetFormat: plan.target,
        packageRoot: getLyceumPackageRoot(`kindle-email-${sourceHash}`),
        outputPath,
        // The source's own language wins when the library has none.
        metadata: options.preserveMetadata === false ? { title } : metadata,
        pdfImageTempDir: sourceFormat === "pdf"
          ? path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", `kindle-email-${sourceHash}`)
          : undefined,
        conversionOptions: { ...options.conversionOptions, ...(plan.compress ? EMAIL_COMPRESSED_IMAGES : {}) },
      }, {
        signal,
        onProgress: onProgress
          ? (progress, message) => onProgress(0.05 + Math.min(1, Math.max(0, progress)) * 0.65, "converting", message)
          : undefined,
      });
      return { success: true, filePath: outputPath, fileName, converted: true, outputFormat, tempDir };
    }

    onProgress?.(0.2, "preparing");
    await fs.promises.copyFile(localPath, outputPath);
    if (options.preserveMetadata !== false && (sourceFormat === "epub" || sourceFormat === "pdf")) {
      const stamped = await writeBookMetadataInWorker({
        filePath: outputPath, fileType: sourceFormat, metadata, backupPath: path.join(tempDir, "before-metadata"),
      }).catch(() => null);
      if (stamped && !stamped.fileResult.success) {
        console.warn("[kindle:email] Could not stamp metadata on the copy:", stamped.fileResult.error);
      }
    }
    return { success: true, filePath: outputPath, fileName, converted: false, outputFormat, tempDir };
  } catch (error) {
    await removeKindleTempDir(tempDir);
    return { success: false, error: kindleErrorFromException(error, signal) };
  }
}

async function copyFileToFilesystemKindle(
  sourcePath: string,
  device: KindleSendDevice,
  destinationParts: string[],
  fileName: string,
): Promise<KindleCopyResult> {
  if (!device.rootPath) {
    return { success: false, error: "Dispositivo USB invalido" };
  }

  const targetDir = path.join(device.rootPath, ...destinationParts);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetPath = getUniquePathInDir(targetDir, fileName);
  const sourceBytes = fs.statSync(sourcePath).size;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      // gvfs MTP mounts (newer Kindles on Linux) need `gio copy`.
      await copyFileToVolume(sourcePath, targetPath);
    } catch (error) {
      if (attempt === 2) {
        return {
          success: false,
          verified: false,
          bytes: sourceBytes,
          error: error instanceof Error ? error.message : "Falha ao copiar para o dispositivo",
        };
      }
      continue;
    }
    const copiedBytes = fs.existsSync(targetPath) ? fs.statSync(targetPath).size : -1;
    if (copiedBytes === sourceBytes) {
      return {
        success: true,
        outputPath: targetPath,
        outputName: path.basename(targetPath),
        verified: true,
        bytes: copiedBytes,
        note: attempt > 1 ? "Copia verificada apos uma nova tentativa" : "Copia verificada por tamanho",
      };
    }

    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
  }

  return {
    success: false,
    verified: false,
    bytes: sourceBytes,
    error: "A copia terminou com tamanho diferente do arquivo de origem",
  };
}

async function copyFileToMtpKindle(
  sourcePath: string,
  device: KindleSendDevice,
  destinationParts: string[],
  fileName: string,
): Promise<KindleCopyResult> {
  if (process.platform !== "win32" || !device.devicePath || !device.storageName) {
    return { success: false, error: "Dispositivo MTP invalido" };
  }

  const safeSourcePath = escapePowerShellSingleQuoted(sourcePath);
  const safeDevicePath = escapePowerShellSingleQuoted(device.devicePath);
  const safeStorageName = escapePowerShellSingleQuoted(device.storageName);
  const safeFileName = escapePowerShellSingleQuoted(fileName);
  const partsLiteral = destinationParts
    .map((part) => `'${escapePowerShellSingleQuoted(part)}'`)
    .join(",");

  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$sourcePath = '${safeSourcePath}'
$devicePath = '${safeDevicePath}'
$storageName = '${safeStorageName}'
$fileName = '${safeFileName}'
$parts = @(${partsLiteral})
$shell = New-Object -ComObject Shell.Application
$computer = $shell.Namespace(17)
$device = $null

foreach ($candidate in $computer.Items()) {
  if ([string]$candidate.Path -eq $devicePath) {
    $device = $candidate
    break
  }
}

if ($null -eq $device) {
  [PSCustomObject]@{ success = $false; error = 'Kindle nao encontrado' } | ConvertTo-Json -Depth 4
  exit
}

$storage = $null
foreach ($candidate in @($device.GetFolder.Items() | Where-Object { $_.IsFolder })) {
  if ([string]$candidate.Name -eq $storageName) {
    $storage = $candidate
    break
  }
}

if ($null -eq $storage) {
  [PSCustomObject]@{ success = $false; error = 'Armazenamento interno nao encontrado' } | ConvertTo-Json -Depth 4
  exit
}

function Get-OrCreateFolder($folderItem, [string]$name) {
  $folder = $folderItem.GetFolder
  foreach ($child in @($folder.Items() | Where-Object { $_.IsFolder })) {
    if ([string]$child.Name -eq $name) { return $child }
  }

  try { $folder.NewFolder($name) } catch {}
  for ($i = 0; $i -lt 40; $i++) {
    foreach ($child in @($folder.Items() | Where-Object { $_.IsFolder })) {
      if ([string]$child.Name -eq $name) { return $child }
    }
    Start-Sleep -Milliseconds 250
  }

  return $null
}

$target = $storage
foreach ($part in $parts) {
  if ([string]::IsNullOrWhiteSpace($part)) { continue }
  $target = Get-OrCreateFolder $target $part
  if ($null -eq $target) {
    [PSCustomObject]@{ success = $false; error = "Nao foi possivel criar/acessar a pasta $part" } | ConvertTo-Json -Depth 4
    exit
  }
}

$targetFolder = $target.GetFolder
$existing = @{}
foreach ($child in @($targetFolder.Items())) {
  $existing[[string]$child.Name.ToLowerInvariant()] = $true
}

$base = [System.IO.Path]::GetFileNameWithoutExtension($fileName)
$ext = [System.IO.Path]::GetExtension($fileName)
$targetName = $fileName
$index = 2
while ($existing.ContainsKey($targetName.ToLowerInvariant())) {
  $targetName = "$base ($index)$ext"
  $index += 1
}

$stagingRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'lyceum-kindle-mtp'
$staleBefore = (Get-Date).AddDays(-7)
if (Test-Path -LiteralPath $stagingRoot) {
  Get-ChildItem -LiteralPath $stagingRoot -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt $staleBefore } |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}
$stagingDir = Join-Path $stagingRoot ([System.Guid]::NewGuid().ToString('N'))
$stagingPath = Join-Path $stagingDir $targetName
$expectedBytes = [int64](Get-Item -LiteralPath $sourcePath).Length

try {
  New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null
  Copy-Item -LiteralPath $sourcePath -Destination $stagingPath -Force
} catch {
  [PSCustomObject]@{ success = $false; error = 'Nao foi possivel preparar o arquivo temporario para MTP' } | ConvertTo-Json -Depth 4
  exit
}

$sourceFolder = $shell.Namespace($stagingDir)
if ($null -eq $sourceFolder) {
  if (Test-Path -LiteralPath $stagingDir) { Remove-Item -LiteralPath $stagingDir -Recurse -Force }
  [PSCustomObject]@{ success = $false; error = 'Pasta temporaria de envio nao encontrada' } | ConvertTo-Json -Depth 4
  exit
}

$sourceItem = $sourceFolder.ParseName($targetName)
if ($null -eq $sourceItem) {
  if (Test-Path -LiteralPath $stagingDir) { Remove-Item -LiteralPath $stagingDir -Recurse -Force }
  [PSCustomObject]@{ success = $false; error = 'Arquivo temporario de envio nao encontrado' } | ConvertTo-Json -Depth 4
  exit
}

$targetFolder.CopyHere($sourceItem, 16)

for ($i = 0; $i -lt 240; $i++) {
  foreach ($child in @($targetFolder.Items())) {
    if ([string]$child.Name -eq $targetName) {
      $reportedBytes = 0
      try { $reportedBytes = [int64]$child.Size } catch { $reportedBytes = 0 }
      if ($reportedBytes -gt 0 -and $reportedBytes -ne $expectedBytes) { continue }
      $verified = $reportedBytes -eq $expectedBytes
      if ($verified -and (Test-Path -LiteralPath $stagingDir)) {
        Remove-Item -LiteralPath $stagingDir -Recurse -Force
      }
      [PSCustomObject]@{
        success = $true
        outputName = $targetName
        outputPath = (($parts -join '/') + '/' + $targetName)
        verified = $verified
        bytes = $expectedBytes
        note = $(if ($verified) { 'Copia MTP verificada por tamanho' } else { 'Arquivo detectado no Kindle; tamanho MTP indisponivel. Staging preservado para concluir a transferencia.' })
      } | ConvertTo-Json -Depth 4
      exit
    }
  }
  Start-Sleep -Milliseconds 250
}

[PSCustomObject]@{ success = $false; error = 'Tempo esgotado ao confirmar a copia no Kindle; staging preservado para diagnostico' } | ConvertTo-Json -Depth 4
`;

  try {
    const result = (await runWindowsPowerShellJson<{
      success: boolean;
      outputName?: string;
      outputPath?: string;
      verified?: boolean;
      bytes?: number;
      note?: string;
      error?: string;
    }>(script))[0];

    if (result?.success) {
      return {
        success: true,
        outputName: result.outputName,
        outputPath: result.outputPath,
        verified: result.verified === true,
        bytes: result.bytes,
        note: result.note,
      };
    }

    return { success: false, error: result?.error || "Erro ao copiar para o Kindle" };
  } catch (error) {
    console.error("[kindle:copy-mtp] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Erro ao copiar para o Kindle",
    };
  }
}

/**
 * Converts (when needed) and copies one book to the Kindle with its page
 * numbers (APNX) and library cover, reporting each step.
 */
export async function sendOneBookToKindle(
  book: KindleSendBookInput,
  device: KindleSendDevice,
  options: KindleSendOptions,
  onProgress?: KindleSendProgress,
  signal?: AbortSignal,
): Promise<KindleSendItemResult> {
  let tempDir: string | undefined;
  let keepStaging = false;
  try {
    onProgress?.(0.02, "preparing");
    const prepared = await prepareKindleTransferFile(book, device, options, onProgress, signal);
    tempDir = prepared.tempDir;
    if (!prepared.success || !prepared.filePath || !prepared.fileName) {
      return kindleFailure(book, prepared.error || { code: "unknown" });
    }
    if (signal?.aborted) return kindleFailure(book, { code: "canceled" });

    onProgress?.(0.84, "copying");
    const destinationParts = getKindleDestinationParts(options, device, book.author);
    const copied = device.isMtp
      ? await copyFileToMtpKindle(prepared.filePath, device, destinationParts, prepared.fileName)
      : await copyFileToFilesystemKindle(prepared.filePath, device, destinationParts, prepared.fileName);
    // Windows MTP copies finish asynchronously: an unconfirmed copy still reads the staging file.
    keepStaging = device.isMtp && copied.success && !copied.verified;

    if (copied.success) {
      onProgress?.(0.92, "cover");
      try {
        await copyKindleLibraryThumbnail(prepared.filePath, book.fileHash, device);
      } catch (error) {
        console.warn("[kindle] Failed to write the cover to the Kindle library:", error);
      }
    }

    let pageCount: number | undefined;
    if (copied.success && prepared.apnxPath) {
      onProgress?.(0.96, "pageNumbers");
      try {
        const apnxCopied = await copyApnxToKindle(
          prepared.apnxPath,
          device,
          destinationParts,
          copied.outputName || prepared.fileName,
        );
        if (apnxCopied) pageCount = prepared.pageCount;
      } catch (error) {
        console.warn("[kindle] Failed to copy APNX:", error);
      }
    }

    if (!copied.success) {
      onProgress?.(1, "done");
      return kindleFailure(book, { code: "copy-failed", detail: copied.error });
    }
    onProgress?.(1, "done");
    if (copied.note) console.info(`[kindle] ${book.title}: ${copied.note}`);
    return {
      fileHash: book.fileHash,
      title: book.title,
      success: true,
      status: prepared.converted ? "converted" : "sent",
      outputName: copied.outputName,
      outputPath: copied.outputPath,
      outputFormat: path.extname(prepared.fileName).slice(1).toLowerCase(),
      verified: copied.verified,
      bytes: copied.bytes,
      note: copied.note,
      pageCount,
    };
  } catch (error) {
    return kindleFailure(book, kindleErrorFromException(error, signal));
  } finally {
    if (!keepStaging) await removeKindleTempDir(tempDir);
  }
}

/** A moved book leaves the computer through the system's bin, and only once its copy was checked. */
async function trashSentBook(book: KindleSendBookInput, result: KindleSendItemResult): Promise<boolean> {
  const filePath = getDocumentByHash(book.fileHash)?.filePath;
  if (!result.verified || !filePath || filePath !== book.filePath) return false;
  return shell.trashItem(filePath).then(() => true, () => false);
}

export async function sendBooksToKindle(options: KindleSendOptions): Promise<{
  success: boolean;
  device?: KindleSendDevice;
  sent: number;
  failed: number;
  results: KindleSendItemResult[];
  error?: string;
  errorCode?: KindleSendErrorCode;
}> {
  const devices = await listKindleSendDevices();
  const device = options.deviceId
    ? devices.find((candidate) => candidate.id === options.deviceId)
    : devices[0];

  if (!device) {
    return {
      success: false,
      sent: 0,
      failed: options.books.length,
      results: [],
      error: "no-device",
      errorCode: "no-device",
    };
  }

  const results: KindleSendItemResult[] = [];
  activeKindleSend?.abort();
  const controller = new AbortController();
  activeKindleSend = controller;

  try {
    for (const book of options.books) {
      if (controller.signal.aborted) {
        results.push(kindleFailure(book, { code: "canceled" }));
        continue;
      }
      const result = await sendOneBookToKindle(book, device, options, (progress, stage, detail) => {
        sendToMainWindow("kindle:send-progress", { fileHash: book.fileHash, progress, stage, detail });
      }, controller.signal);
      results.push(options.removeSource && result.success ? { ...result, sourceRemoved: await trashSentBook(book, result) } : result);
    }
  } finally {
    if (activeKindleSend === controller) activeKindleSend = null;
  }

  const sent = results.filter((result) => result.success).length;
  const failed = results.length - sent;
  announceUsbChange();

  return {
    success: failed === 0,
    device,
    sent,
    failed,
    results,
  };
}

export interface KindleSendDevice {
  id: string;
  name: string;
  kind: "kindle" | "kobo" | "ereader";
  isMtp: boolean;
  rootPath?: string;
  devicePath?: string;
  storageName?: string;
  destinationLabel: string;
}

export interface KindleSendBookInput {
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
  /** Page count of the printed edition, used to spread real page numbers. */
  printPageCount?: number | null;
}

type KindlePageNumbersMode = "auto" | "off" | "target-count" | "estimate";

export interface KindleSendOptions {
  deviceId?: string;
  books: KindleSendBookInput[];
  convertToAzw3?: boolean;
  preserveMetadata?: boolean;
  organizeByAuthor?: boolean;
  /** The file goes to the bin of the computer after it is on the device. */
  removeSource?: boolean;
  /** Folder of the device; its usual one when left out. */
  destination?: string;
  /** Real page numbers via an APNX sidecar (USB only). Defaults to "auto". */
  pageNumbers?: KindlePageNumbersMode;
  charsPerPage?: number;
  /** Conversion settings (layout, images, fonts, Kindle profile...) for AZW3 output. */
  conversionOptions?: LyceumConversionOptions;
}

/** `detail` is the raw worker message (e.g. the chapter being converted). */
export type KindleSendProgress = (progress: number, stage: KindleSendStage, detail?: string) => void;

interface KindleSendItemResult {
  fileHash: string;
  title: string;
  success: boolean;
  status: "sent" | "converted" | "skipped" | "error";
  outputName?: string;
  outputPath?: string;
  sourcePath?: string;
  verified?: boolean;
  bytes?: number;
  note?: string;
  error?: string;
  /** Translatable failure: the renderer picks the message from the code. */
  errorCode?: KindleSendErrorCode;
  errorParams?: Record<string, string | number>;
  /** Number of real pages written to the APNX sidecar, when one was copied. */
  pageCount?: number;
  /** The file of the computer went to the bin, because it was moved. */
  sourceRemoved?: boolean;
  /** Format actually delivered (e.g. "azw3", "epub"). */
  outputFormat?: string;
}

function kindleFailure(book: KindleSendBookInput, error: KindleSendError): KindleSendItemResult {
  return {
    fileHash: book.fileHash,
    title: book.title,
    success: false,
    status: "error",
    error: error.detail || error.code,
    errorCode: error.code,
    errorParams: error.params,
  };
}

function kindleErrorFromException(error: unknown, signal?: AbortSignal): KindleSendError {
  if (signal?.aborted) return { code: "canceled" };
  if (error instanceof KindleEmailError) return toKindleSendError(error);
  return { code: "conversion-failed", detail: error instanceof Error ? error.message : String(error) };
}

const KINDLE_SEND_TEMP_DIRS = ["lyceum-kindle-send", "lyceum-kindle-email"];

async function removeKindleTempDir(dir: string | undefined) {
  if (!dir) return;
  const tempRoot = app.getPath("temp");
  if (!KINDLE_SEND_TEMP_DIRS.some((name) => isPathWithin(path.join(tempRoot, name), dir))) return;
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

/** Leftovers of interrupted sends (crash, app closed mid-transfer). */
export async function cleanupStaleKindleTempDirs(maxAgeMs = 24 * 60 * 60 * 1000) {
  for (const name of KINDLE_SEND_TEMP_DIRS) {
    const root = path.join(app.getPath("temp"), name);
    const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const dir = path.join(root, entry.name);
      const stats = await fs.promises.stat(dir).catch(() => null);
      if (stats && Date.now() - stats.mtimeMs > maxAgeMs) await removeKindleTempDir(dir);
    }
  }
}

/** One Kindle batch at a time; "kindle:cancel-send" aborts it. */
let activeKindleSend: AbortController | null = null;

interface KindleCopyResult {
  success: boolean;
  outputPath?: string;
  outputName?: string;
  verified?: boolean;
  bytes?: number;
  note?: string;
  error?: string;
}

/** Sanitizes renderer-provided Kindle send options. */
export function normalizeKindleSendOptions(options: KindleSendOptions): KindleSendOptions {
  return {
    ...options,
    books: Array.isArray(options?.books) ? options.books : [],
    convertToAzw3: options?.convertToAzw3 ?? true,
    preserveMetadata: options?.preserveMetadata ?? true,
    organizeByAuthor: options?.organizeByAuthor ?? false,
    removeSource: options?.removeSource === true,
    destination: options?.destination || undefined,
    pageNumbers: (["auto", "off", "target-count", "estimate"] as const).includes(options?.pageNumbers as KindlePageNumbersMode)
      ? options.pageNumbers
      : "estimate",
    charsPerPage: Number.isFinite(options?.charsPerPage) && Number(options.charsPerPage) >= 200
      ? Math.min(20000, Math.floor(Number(options.charsPerPage)))
      : undefined,
    conversionOptions: options?.conversionOptions && typeof options.conversionOptions === "object"
      ? options.conversionOptions
      : undefined,
  };
}

export interface KindleEmailSendOptions {
  books: KindleSendBookInput[];
  preserveMetadata?: boolean;
  convertPdfToEpub?: boolean;
  compressImages?: boolean;
  conversionOptions?: Pick<LyceumConversionOptions, "engine">;
}

/** Sends a batch by e-mail; "kindle:cancel-send" aborts it like a USB batch. */
export async function sendBooksByEmail(service: KindleEmailService, options: KindleEmailSendOptions) {
  const config = service.getPublicConfig();
  const books = Array.isArray(options?.books) ? options.books : [];
  const results: KindleSendItemResult[] = [];
  activeKindleSend?.abort();
  const controller = new AbortController();
  activeKindleSend = controller;
  try {
    for (const book of books) {
      const onProgress: KindleSendProgress = (progress, stage, detail) => {
        sendToMainWindow("kindle:send-progress", { fileHash: book.fileHash, progress, stage, detail });
      };
      if (controller.signal.aborted) {
        results.push(kindleFailure(book, { code: "canceled" }));
        continue;
      }
      let tempDir: string | undefined;
      try {
        onProgress(0.02, "preparing");
        const prepared = await prepareKindleEmailFile(book, {
          preserveMetadata: options?.preserveMetadata ?? true,
          convertPdfToEpub: options?.convertPdfToEpub ?? false,
          compressImages: options?.compressImages ?? false,
          conversionOptions: options?.conversionOptions,
          maxBytes: config.maxAttachmentBytes,
        }, onProgress, controller.signal);
        tempDir = prepared.tempDir;
        if (!prepared.success || !prepared.filePath || !prepared.fileName) {
          results.push(kindleFailure(book, prepared.error || { code: "unknown" }));
          onProgress(1, "done");
          continue;
        }
        if (controller.signal.aborted) {
          results.push(kindleFailure(book, { code: "canceled" }));
          continue;
        }
        onProgress(0.75, "sending");
        const sent = await service.send({ filePath: prepared.filePath, fileName: prepared.fileName }, book.title);
        onProgress(1, "done");
        results.push({
          fileHash: book.fileHash,
          title: book.title,
          success: true,
          status: prepared.converted ? "converted" : "sent",
          outputName: prepared.fileName,
          outputFormat: prepared.outputFormat,
          bytes: sent.bytes,
          verified: false,
        });
      } catch (error) {
        results.push(kindleFailure(book, kindleErrorFromException(error, controller.signal)));
        onProgress(1, "done");
      } finally {
        await removeKindleTempDir(tempDir);
      }
    }
  } finally {
    if (activeKindleSend === controller) activeKindleSend = null;
  }
  const sent = results.filter((result) => result.success).length;
  return { success: sent === results.length, sent, failed: results.length - sent, results };
}

/** Aborts the running USB or e-mail batch, if any. */
export function cancelKindleSend() {
  activeKindleSend?.abort();
}
