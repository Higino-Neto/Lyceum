// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import useBooks from "./useBooks";

afterEach(() => vi.unstubAllGlobals());

it("reads again the lists beside the page, and leaves the account and the devices alone", async () => {
  vi.stubGlobal("api", {
    listBooks: async () => ({ items: [], total: 0, hasMore: false, offset: 0, limit: 48 }),
    getCategories: async () => [],
  });
  const outside = vi.fn(async () => 1);
  const logged = vi.fn(async () => 1);
  const device = vi.fn(async () => 1);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const options = { section: "synced", search: "a", sort: "recent", fileType: "all", folderPath: null, includeSubfolders: true } as const;
  const { result } = renderHook(() => {
    useQuery({ queryKey: ["books", "outside-filters", "a", "recent"], queryFn: outside });
    useQuery({ queryKey: ["books"], queryFn: logged });
    useQuery({ queryKey: ["books", "devices", "a", "recent"], queryFn: device });
    return useBooks(options);
  }, { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));

  await act(() => result.current.refreshBooks());

  expect(outside).toHaveBeenCalledTimes(2);
  expect(logged).toHaveBeenCalledTimes(1);
  expect(device).toHaveBeenCalledTimes(1);
});
