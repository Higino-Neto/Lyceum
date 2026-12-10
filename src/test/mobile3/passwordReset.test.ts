import { describe, expect, it, vi } from "vitest";
import { passwordResetRedirect, sendPasswordResetEmail } from "../../mobile/passwordReset";

const config = { url: "https://abc.supabase.co/", anonKey: "public-key" };

describe("password reset", () => {
  it("points the e-mail link at the reset page with the project in the query", () => {
    const url = new URL(passwordResetRedirect(config));
    expect(url.origin + url.pathname).toBe("https://higino-neto.github.io/Lyceum/reset-password/");
    expect(url.searchParams.get("u")).toBe("https://abc.supabase.co");
    expect(url.searchParams.get("k")).toBe("public-key");
  });
  it("requests the recovery e-mail without a PKCE challenge", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendPasswordResetEmail("a@b.co", config, fetcher as unknown as typeof fetch);
    const [endpoint, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint.startsWith("https://abc.supabase.co/auth/v1/recover?redirect_to=")).toBe(true);
    expect(JSON.parse(String(init.body))).toEqual({ email: "a@b.co" });
  });
  it("surfaces the server message on failure", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ msg: "rate limited" }), { status: 429 }));
    await expect(sendPasswordResetEmail("a@b.co", config, fetcher as unknown as typeof fetch)).rejects.toThrow("rate limited");
  });
});
