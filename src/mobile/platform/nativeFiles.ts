import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * Bridge to LyceumFilesPlugin (Android). File contents never cross the
 * bridge: the native side streams copies and hashes, JavaScript gets paths.
 */
export interface NativeCopyResult {
  path: string;
  size: number;
  sha256: string;
}

export interface NativeStat {
  exists: boolean;
  size?: number;
  modifiedAt?: number;
  name?: string;
  path?: string;
  denied?: boolean;
}

export interface NativeBookFile {
  path: string;
  name: string;
  size: number;
  modifiedAt: number;
}

export interface NativeBookFolder {
  path: string;
  name: string;
  count: number;
  depth: number;
}

interface LyceumFilesPlugin {
  getPaths(): Promise<{ files: string; cache: string; external: string; download: string }>;
  copy(options: { source: string; destination: string; requestId?: string; size?: number }): Promise<NativeCopyResult>;
  cancel(options: { requestId: string }): Promise<void>;
  hash(options: { source: string }): Promise<{ sha256: string; size: number }>;
  writeBase64(options: { path: string; data: string }): Promise<{ path: string; size: number }>;
  move(options: { from: string; to: string }): Promise<{ path: string }>;
  remove(options: { path: string }): Promise<{ removed: boolean }>;
  stat(options: { source: string }): Promise<NativeStat>;
  storageAccess(): Promise<{ granted: boolean; sdk: number }>;
  requestStorageAccess(): Promise<{ granted: boolean }>;
  listBooks(options: { root: string; maxDepth?: number; maxFiles?: number }): Promise<{ files: NativeBookFile[]; truncated: boolean }>;
  discoverBookFolders(options?: { maxDepth?: number }): Promise<{ root: string; folders: NativeBookFolder[] }>;
  watch(options: { paths: string[] }): Promise<void>;
  addListener(eventName: "copyProgress", listener: (event: { requestId: string; loaded: number; total: number }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "folderChanged", listener: (event: { folder: string; name: string; removed: boolean }) => void): Promise<PluginListenerHandle>;
}

export const LyceumFiles = registerPlugin<LyceumFilesPlugin>("LyceumFiles");

export function supportsNativeFiles() {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LyceumFiles");
}

let pathsPromise: ReturnType<LyceumFilesPlugin["getPaths"]> | null = null;
export function nativePaths() {
  if (!pathsPromise) pathsPromise = LyceumFiles.getPaths();
  return pathsPromise;
}

/** URL the WebView can fetch for an absolute path or content:// URI. */
export function webUrlFor(pathOrUri: string) {
  if (pathOrUri.startsWith("content://")) return Capacitor.convertFileSrc(pathOrUri);
  const absolute = pathOrUri.startsWith("file://") ? pathOrUri : `file://${pathOrUri}`;
  return Capacitor.convertFileSrc(absolute);
}

let requestCounter = 0;

/** Streams a file natively, reporting progress and honouring an AbortSignal. */
export async function copyNative(
  source: string,
  destination: string,
  { size, signal, onProgress }: { size?: number; signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void } = {},
): Promise<NativeCopyResult> {
  requestCounter += 1;
  const requestId = `copy_${Date.now()}_${requestCounter}`;
  let listener: PluginListenerHandle | null = null;
  if (onProgress) {
    listener = await LyceumFiles.addListener("copyProgress", (event) => {
      if (event.requestId === requestId) onProgress(event.loaded, event.total || size || 0);
    });
  }
  const abort = () => { void LyceumFiles.cancel({ requestId }); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (signal?.aborted) throw new DOMException("cancelled", "AbortError");
    return await LyceumFiles.copy({ source, destination, requestId, size });
  } catch (error) {
    if (signal?.aborted || (error as { code?: string })?.code === "CANCELLED") throw new DOMException("cancelled", "AbortError");
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
    await listener?.remove();
  }
}
