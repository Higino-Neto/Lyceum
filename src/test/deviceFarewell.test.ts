// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = { user: { id: "ana" }, access_token: "old", refresh_token: "r1" };
vi.mock("../lib/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }),
  getSupabaseConfig: () => ({ url: "https://server.test", anonKey: "anon" }),
}));

import { prepareGoodbye, sayGoodbye } from "../features/devices/account/farewell";

const net = vi.fn();
const asked = () => net.mock.calls.map(([url, init]) => `${init.method} ${String(url).replace("https://server.test", "")} ${init.headers.Authorization}`);
const answer = (status: number, body: unknown = {}) => ({ status, ok: status < 300, json: async () => body });
const waiting = () => localStorage.getItem("lyceum:device-goodbye") !== null;

describe("signing out before the server can be told", () => {
  beforeEach(async () => {
    localStorage.clear();
    net.mockReset();
    vi.stubGlobal("fetch", net);
    await prepareGoodbye("ana", "pc");
  });

  it("waits for a connection, then takes the device from the list and ends the session", async () => {
    net.mockRejectedValue(new TypeError("fetch failed"));
    await sayGoodbye(null);
    expect(waiting()).toBe(true);
    net.mockReset().mockResolvedValue(answer(204));
    await sayGoodbye(null);
    expect(asked()).toEqual(["DELETE /rest/v1/devices?id=eq.pc Bearer old", "POST /auth/v1/logout?scope=local Bearer old"]);
    expect(waiting()).toBe(false);
  });

  it("renews a session that grew old meanwhile", async () => {
    net.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200, { access_token: "new", refresh_token: "r2" })).mockResolvedValue(answer(204));
    await sayGoodbye("someone else");
    expect(asked().at(-2)).toBe("DELETE /rest/v1/devices?id=eq.pc Bearer new");
    expect(waiting()).toBe(false);
  });

  it("does nothing to someone who came back", async () => {
    await sayGoodbye("ana");
    expect(net).not.toHaveBeenCalled();
    expect(waiting()).toBe(false);
  });
});
