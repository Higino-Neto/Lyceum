// @vitest-environment node
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { signInWithBrowser } from "./browser-sign-in";

const request = { serverUrl: "https://example.supabase.co", provider: "github" as const, done: "<b>Pronto</b>", failed: "Não" };

describe("sign-in in the browser", () => {
  it("gives the code of the answer and the verifier it was asked with", async () => {
    let challenge = "";
    let page: Promise<Response> | undefined;
    const { code, verifier } = await signInWithBrowser(request, async (address) => {
      const url = new URL(address);
      expect(url.origin + url.pathname).toBe("https://example.supabase.co/auth/v1/authorize");
      expect(url.searchParams.get("provider")).toBe("github");
      challenge = url.searchParams.get("code_challenge")!;
      const back = url.searchParams.get("redirect_to")!;
      // Another page of the browser cannot answer in its place.
      expect((await fetch(`${new URL(back).origin}/auth/callback?code=forged`)).status).toBe(404);
      page = fetch(`${back}&code=abc`);
    });
    expect(code).toBe("abc");
    expect(crypto.createHash("sha256").update(verifier).digest("base64url")).toBe(challenge);
    expect(await (await page!).text()).toContain("&#60;b&#62;Pronto");
  });

  it("says when it was refused, canceled, or asked of an unsafe server", async () => {
    await expect(signInWithBrowser(request, async (address) => {
      await fetch(`${new URL(address).searchParams.get("redirect_to")}&error=access_denied`);
    })).rejects.toThrow("canceled");
    const stop = new AbortController();
    const waiting = signInWithBrowser(request, () => stop.abort(), stop.signal);
    await expect(waiting).rejects.toThrow("canceled");
    await expect(signInWithBrowser({ ...request, serverUrl: "http://example.com" }, () => undefined)).rejects.toThrow("invalid-server");
  });
});
