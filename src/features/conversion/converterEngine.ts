import { useEffect, useState } from "react";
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

export interface NextConverterFormats {
  read: string[];
  write: string[];
}

let nextConverterFormats: Promise<NextConverterFormats | null> | null = null;

/**
 * Formats the new converter reads and writes, when it is turned on in
 * Settings → Beta features; null otherwise. Outputs only it writes, like
 * KEPUB, are offered only then. Reads the setting itself: the conversion
 * window has no settings provider.
 */
export function useNextConverterFormats(): NextConverterFormats | null {
  const formats = useEngineFormats();
  return selectedEngine().engine === "next" ? formats : null;
}

/** What the new converter reads and writes, turned on or not; null when this build lacks it. */
export function useEngineFormats(): NextConverterFormats | null {
  const [formats, setFormats] = useState<NextConverterFormats | null>(null);
  useEffect(() => {
    let mounted = true;
    nextConverterFormats ??= Promise.resolve(window.api?.nextConverterFormats?.() ?? null).catch(() => null);
    void nextConverterFormats.then((value) => mounted && setFormats(value));
    return () => {
      mounted = false;
    };
  }, []);
  return formats;
}
