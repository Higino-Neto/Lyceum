import { LyceumFiles, supportsNativeFiles } from "../platform/nativeFiles";
import type { MobileSourceFolder } from "../types";

export function makeSourceFolder(name: string, extra: Partial<MobileSourceFolder>): MobileSourceFolder {
  const now = new Date().toISOString();
  return { id: `source_${Date.now()}_${Math.random().toString(16).slice(2)}`, name, createdAt: now, lastImportedAt: now, lastFileCount: 0, ...extra };
}

/** Requests All files access and, when granted, adds the Download folder (watched). */
export async function enableDeviceAccess(): Promise<boolean> {
  if (!supportsNativeFiles()) return false;
  const current = await LyceumFiles.storageAccess();
  if (current.granted) return true;
  const result = await LyceumFiles.requestStorageAccess();
  return result.granted;
}
