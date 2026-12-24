import { useEffect, useState } from "react";

const WAITING = new Set(["available", "downloading", "downloaded"]);

/** A newer version of the app can be downloaded or installed. */
export function useUpdateWaiting(): boolean {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    let mounted = true;
    const follow = (state: unknown) => {
      const status = (state as { status?: string } | null)?.status;
      if (mounted) setWaiting(status !== undefined && WAITING.has(status));
    };
    void window.api?.updatesGetStatus?.().then(follow).catch(() => undefined);
    const unsubscribe = window.api?.onUpdatesStatusChanged?.(follow);
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);
  return waiting;
}
