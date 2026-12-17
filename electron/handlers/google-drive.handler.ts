import type { IpcMain } from "electron";
import {
  DriveError,
  type DriveBackupOptions,
  type DriveListOptions,
  type DriveProgressPayload,
  type GoogleDriveService,
} from "../services/google-drive";

export interface GoogleDriveHandlerDependencies {
  service: () => GoogleDriveService;
  sendProgress: (payload: DriveProgressPayload) => void;
  /** Library files changed on disk outside the watcher's view (downloads). */
  onLibraryChanged: () => void;
  focusWindow: () => void;
}

function failure(error: unknown) {
  if (error instanceof DriveError) return { success: false as const, error: error.message, code: error.code };
  return { success: false as const, error: error instanceof Error ? error.message : String(error), code: "unknown" as const };
}

function isDriveId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
}

export function registerGoogleDriveHandlers(ipcMain: IpcMain, deps: GoogleDriveHandlerDependencies) {
  let activeTransfer: AbortController | null = null;

  ipcMain.handle("drive:status", () => deps.service().getStatus());

  ipcMain.handle("drive:connect", async () => {
    try {
      const { status, pickedIds } = await deps.service().connect();
      return { success: true as const, status, pickedIds };
    } catch (error) {
      return failure(error);
    } finally {
      deps.focusWindow();
    }
  });

  ipcMain.handle("drive:cancel-connect", () => {
    deps.service().cancelConnect();
    return true;
  });

  ipcMain.handle("drive:disconnect", () => deps.service().disconnect());

  ipcMain.handle("drive:list", async (_, rawOptions: DriveListOptions | undefined) => {
    const options: DriveListOptions = {
      folderId: isDriveId(rawOptions?.folderId) ? rawOptions.folderId : undefined,
      query: typeof rawOptions?.query === "string" ? rawOptions.query.slice(0, 200) : undefined,
    };
    try {
      return { success: true as const, listing: await deps.service().list(options) };
    } catch (error) {
      return failure(error);
    }
  });

  ipcMain.handle("drive:thumbnail", async (_, fileId: unknown) => {
    if (!isDriveId(fileId)) return null;
    try {
      return await deps.service().thumbnail(fileId);
    } catch {
      return null;
    }
  });

  ipcMain.handle("drive:download", async (_, input: { fileIds?: unknown; folderId?: unknown; targetFolder?: unknown }) => {
    const fileIds = Array.isArray(input?.fileIds) ? input.fileIds.filter(isDriveId).slice(0, 5000) : [];
    const folderId = isDriveId(input?.folderId) ? input.folderId : undefined;
    const targetFolder = typeof input?.targetFolder === "string" ? input.targetFolder : undefined;
    if (fileIds.length === 0 && !folderId) return { success: false as const, error: "nothing-selected", code: "unknown" as const };
    activeTransfer?.abort();
    const controller = new AbortController();
    activeTransfer = controller;
    try {
      const result = await deps.service().download({ fileIds, folderId, targetFolder }, deps.sendProgress, controller.signal);
      if (result.downloaded > 0) deps.onLibraryChanged();
      return { success: true as const, result };
    } catch (error) {
      return failure(error);
    } finally {
      if (activeTransfer === controller) activeTransfer = null;
    }
  });

  ipcMain.handle("drive:backup-candidates", async () => {
    try {
      return { success: true as const, candidates: await deps.service().backupCandidates() };
    } catch (error) {
      return failure(error);
    }
  });

  ipcMain.handle("drive:backup", async (_, options: DriveBackupOptions | undefined) => {
    activeTransfer?.abort();
    const controller = new AbortController();
    activeTransfer = controller;
    try {
      const result = await deps.service().backup(
        {
          skipExistingAnywhere: options?.skipExistingAnywhere !== false,
          fileHashes: Array.isArray(options?.fileHashes)
            ? options.fileHashes.filter((hash): hash is string => typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash)).slice(0, 100_000)
            : undefined,
        },
        deps.sendProgress,
        controller.signal,
      );
      return { success: true as const, result };
    } catch (error) {
      return failure(error);
    } finally {
      if (activeTransfer === controller) activeTransfer = null;
    }
  });

  ipcMain.handle("drive:cancel-transfer", () => {
    activeTransfer?.abort();
    return true;
  });
}
