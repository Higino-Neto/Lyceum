/** Puts a prepared file on the e-reader, by its drive or by MTP, with cover and page numbers. */
import path from "node:path";
import { getDocumentByHash } from "../local-database";
import { inspectKindleBookInWorker } from "../workers/processingClient";
import { copyFileToVolume } from "./linux-mtp";
import crypto from "crypto";
import fs from "fs";
import { escapePowerShellSingleQuoted, runWindowsPowerShellJson } from "./usb-devices";
import { getUniquePathInDir, safeReadDir } from "./file-service";
import type { KindleSendDevice, KindleSendOptions, KindleCopyResult } from "./kindle-send-types";
import { sanitizeKindleFileName } from "./kindle-prepare";
import electron from "electron";

const { app } = electron;

/** Where the device keeps books: a Kindle only looks inside "documents". */
export function booksFolderOf(device: { kind: KindleSendDevice["kind"]; rootPath?: string }): string[] {
  if (device.kind === "kindle") return ["documents", "Downloads"];
  const there = device.rootPath ? safeReadDir(device.rootPath).filter((item) => item.isDirectory()).map((item) => item.name) : [];
  return [there.find((name) => name.toLowerCase() === "books") ?? "Books"];
}

function kindleAuthorFolder(author?: string | null): string {
  return sanitizeKindleFileName(author || "Autores desconhecidos", "Autores desconhecidos");
}

export function getKindleDestinationParts(options: Pick<KindleSendOptions, "destination" | "organizeByAuthor">, device: KindleSendDevice, author?: string | null): string[] {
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
export async function copyApnxToKindle(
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

export async function copyFileToFilesystemKindle(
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

export async function copyFileToMtpKindle(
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
