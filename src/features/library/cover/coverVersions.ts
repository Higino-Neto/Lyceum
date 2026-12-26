import { useSyncExternalStore } from "react";

/** How many times each cover was drawn again since the window opened. */
const versions = new Map<string, number>();
const watchers = new Set<() => void>();
let listening = false;

/** The hash in the name of a cover file, which is also its address. */
export function coverHash(thumbnailPath: string | null | undefined): string | undefined {
  const hash = thumbnailPath?.split(/[/\\]/).pop()?.split("-")[0];
  return hash && /^[a-f0-9]{64}$/i.test(hash) ? hash : undefined;
}

function subscribe(watcher: () => void) {
  if (!listening && window.api?.onCoverChanged) {
    listening = true;
    window.api.onCoverChanged((thumbnailPath) => {
      const hash = coverHash(thumbnailPath);
      if (!hash) return;
      versions.set(hash, (versions.get(hash) ?? 0) + 1);
      for (const tell of watchers) tell();
    });
  }
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
}

/**
 * Address of a cover file, the same everywhere it shows. A new image can have
 * the name of the old one, and the window would keep the one it already has.
 */
export function useCoverAddress(thumbnailPath: string | null | undefined): string | undefined {
  const hash = coverHash(thumbnailPath);
  const version = useSyncExternalStore(subscribe, () => (hash ? versions.get(hash) ?? 0 : 0));
  return hash && (version > 0 ? `thumb://${hash}/?v=${version}` : `thumb://${hash}`);
}
