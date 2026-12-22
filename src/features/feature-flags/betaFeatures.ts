import { useEffect, useState } from "react";
import { useAppSettings, type BetaFeature } from "../../contexts/AppSettingsContext";
import { useFeatureFlag } from "./featureFlags";

let nextConverter: Promise<boolean> | null = null;
let pageReader: Promise<boolean> | null = null;

/** The page engine is a native program that not every build carries. Null until known. */
function useHasPageReader(): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    pageReader ??= Promise.resolve(window.api?.hasPageReader?.() ?? false).catch(() => false);
    void pageReader.then((value) => mounted && setAvailable(value));
    return () => {
      mounted = false;
    };
  }, []);
  return available;
}

/** Whether books that are not PDFs open as pages. Null for the moment it takes to know. */
export function useOpensAsPages(): boolean | null {
  const available = useHasPageReader();
  return useAppSettings().settings.betaFeatures.pageReader ? available : false;
}

/** The new converter is only offered by builds that carry it. */
function useHasNextConverter(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let mounted = true;
    nextConverter ??= Promise.resolve(window.api?.hasNextConverter?.() ?? false).catch(() => false);
    void nextConverter.then((value) => mounted && setAvailable(value));
    return () => {
      mounted = false;
    };
  }, []);
  return available;
}

/**
 * Whether each opt-in beta can be turned on for this account. Drive and Kindle
 * e-mail still wait on Google's verification, so the server decides who sees
 * their switch; with it, they stay off until the user turns them on.
 */
export function useAvailableBetaFeatures(): Record<BetaFeature, boolean> {
  const drive = useFeatureFlag("google_drive");
  const kindleEmail = useFeatureFlag("kindle_email");
  const hasNextConverter = useHasNextConverter();
  const hasPageReader = useHasPageReader() === true;
  return {
    googleDrive: drive && Boolean(window.api?.getDriveStatus),
    kindleEmail: kindleEmail && Boolean(window.api?.getKindleEmailConfig),
    loggedBooks: true,
    nextConverter: hasNextConverter,
    pageReader: hasPageReader,
  };
}

/** Available to the account and turned on in Settings → Beta features. */
export function useBetaFeature(feature: BetaFeature): boolean {
  const available = useAvailableBetaFeatures()[feature];
  return useAppSettings().settings.betaFeatures[feature] && available;
}
