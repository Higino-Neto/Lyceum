import { APP_SETTINGS_STORAGE_KEY } from "../../theme/appearance";
import type { LyceumConversionOptions } from "../../lib/lyceum/schema/types";

/**
 * Engine turned on in Settings → Beta features, read when a conversion starts:
 * the queue outlives the screen that filled it.
 */
export function selectedEngine(): Pick<LyceumConversionOptions, "engine"> {
  try {
    const settings = JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY) || "{}") as { betaFeatures?: { nextConverter?: boolean } };
    return settings.betaFeatures?.nextConverter ? { engine: "next" } : {};
  } catch {
    return {};
  }
}
