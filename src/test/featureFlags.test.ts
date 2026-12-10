// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../lib/supabase", () => ({ isSupabaseConfigured: true, supabase: { rpc } }));

import { loadFeatureFlags } from "../features/feature-flags/featureFlags";

describe("loadFeatureFlags", () => {
  beforeEach(() => {
    localStorage.clear();
    rpc.mockReset();
  });

  it("returns the flags the server enables for the user and caches them", async () => {
    rpc.mockResolvedValue({ data: ["google_drive"], error: null });
    const flags = await loadFeatureFlags("user-a");
    expect(rpc).toHaveBeenCalledWith("get_enabled_features");
    expect([...flags]).toEqual(["google_drive"]);
    expect(JSON.parse(localStorage.getItem("lyceum_featureFlags:user-a")!)).toEqual(["google_drive"]);
  });

  it("falls back to the last known flags when offline, and nothing when never seen", async () => {
    localStorage.setItem("lyceum_featureFlags:user-b", JSON.stringify(["kindle_email"]));
    rpc.mockResolvedValue({ data: null, error: new Error("offline") });
    expect([...(await loadFeatureFlags("user-b"))]).toEqual(["kindle_email"]);
    expect([...(await loadFeatureFlags("user-c"))]).toEqual([]);
  });
});
