import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LibraryDevice } from "../../types/DeviceTypes";
import { useAccountDevices } from "./account/useAccountDevices";

const NONE: LibraryDevice[] = [];

/** Every device the library knows, by cable or by the account; the connected ones first. */
export function useDevices() {
  const queryClient = useQueryClient();
  const available = typeof window.api?.listDevices === "function";
  const { data = NONE, isFetched } = useQuery({
    queryKey: ["devices"],
    queryFn: () => window.api.listDevices(),
    staleTime: 30_000,
    enabled: available,
  });
  useEffect(() => {
    if (!available) return;
    return window.api.onUsbDevicesUpdated(() => { void queryClient.invalidateQueries({ queryKey: ["devices"] }); });
  }, [available, queryClient]);
  const account = useAccountDevices();
  const devices = [...data, ...account.devices]
    .sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
  return { devices, loaded: isFetched, queueOf: account.queueOf, sources: account.sources };
}
