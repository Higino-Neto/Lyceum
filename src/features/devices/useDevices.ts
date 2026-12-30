import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LibraryDevice } from "../../types/DeviceTypes";

const NONE: LibraryDevice[] = [];

/** Every device the library knows, plugged in or not. */
export function useDevices(): { devices: LibraryDevice[]; loaded: boolean } {
  const queryClient = useQueryClient();
  const available = typeof window.api?.listDevices === "function";
  const { data } = useQuery({
    queryKey: ["devices"],
    queryFn: () => window.api.listDevices(),
    staleTime: 30_000,
    enabled: available,
  });
  useEffect(() => {
    if (!available) return;
    return window.api.onUsbDevicesUpdated(() => { void queryClient.invalidateQueries({ queryKey: ["devices"] }); });
  }, [available, queryClient]);
  return { devices: data ?? NONE, loaded: data !== undefined };
}
