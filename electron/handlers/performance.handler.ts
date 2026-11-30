import os from "node:os";
import { app, type IpcMain } from "electron";
import { setProcessingEconomyMode } from "../workers/processingClient";

/**
 * Performance mode: the renderer decides (setting + hardware) and tells the
 * main process to scale its background work accordingly.
 */
export function registerPerformanceHandlers(ipcMain: IpcMain) {
  ipcMain.handle("performance:hardware", () => {
    const gpu = app.getGPUFeatureStatus();
    return {
      cpus: os.availableParallelism?.() || os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 1024 ** 3),
      gpuAccelerated: gpu.gpu_compositing?.startsWith("enabled") ?? true,
    };
  });
  ipcMain.handle("performance:set-economy", (_, enabled: unknown) => {
    setProcessingEconomyMode(enabled === true);
    return { success: true };
  });
}
