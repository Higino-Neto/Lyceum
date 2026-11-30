/**
 * Performance mode: "auto" picks economy on modest hardware, "economy" always
 * trims background work, memory caches and visual effects, "max" never does.
 */
export type PerformanceMode = "auto" | "economy" | "max";

export const PERFORMANCE_MODES: PerformanceMode[] = ["auto", "economy", "max"];

export interface HardwareProfile {
  cpus: number;
  memoryGb: number;
  gpuAccelerated: boolean;
}

/** Dual-core, 4 GB of RAM or no GPU compositing: where Lyceum used to struggle. */
export function isModestHardware(hardware: HardwareProfile): boolean {
  return hardware.cpus <= 2 || hardware.memoryGb <= 4 || !hardware.gpuAccelerated;
}

export function resolveEconomyMode(mode: PerformanceMode, hardware: HardwareProfile | null): boolean {
  if (mode === "economy") return true;
  if (mode === "max") return false;
  return hardware ? isModestHardware(hardware) : false;
}

/** Best guess before the main process answers (or outside Electron). */
export function browserHardwareGuess(): HardwareProfile {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    cpus: nav.hardwareConcurrency || 4,
    memoryGb: nav.deviceMemory ?? 8,
    gpuAccelerated: true,
  };
}

export function isPerformanceMode(value: unknown): value is PerformanceMode {
  return PERFORMANCE_MODES.includes(value as PerformanceMode);
}

let economy = false;

/** Read synchronously by non-React code (buffer caches, prefetching). */
export function isEconomyMode(): boolean {
  return economy;
}

export function setEconomyModeFlag(value: boolean) {
  economy = value;
}
