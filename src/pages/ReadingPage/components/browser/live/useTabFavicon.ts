import { useCallback, useRef, useSyncExternalStore } from "react";
import { getTabFavicon, setTabFavicon, subscribeWebTabs } from "../../../../../features/reader-tabs/web/webTabStore";

const cache = new Map<string, Promise<string | null>>();
const MAX_CACHED = 100;

function fetchFavicon(url: string): Promise<string | null> {
  let pending = cache.get(url);
  if (!pending) {
    pending = window.api?.webFetchImage ? window.api.webFetchImage(url).catch(() => null) : Promise.resolve(null);
    cache.set(url, pending);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
  }
  return pending;
}

/** Returns a setter that shows a live page's favicon on its tab (fetched by the main process). */
export function useTabFavicon(tabId: string) {
  const latest = useRef<string | null>(null);
  return useCallback((url: string) => {
    latest.current = url;
    void fetchFavicon(url).then((dataUrl) => {
      if (latest.current === url && dataUrl) setTabFavicon(tabId, dataUrl);
    });
  }, [tabId]);
}

/** Favicon data URL of a tab, if its live page reported one. */
export function useTabFaviconUrl(tabId: string): string | null {
  return useSyncExternalStore(subscribeWebTabs, () => getTabFavicon(tabId), () => null);
}
