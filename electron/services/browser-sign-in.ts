/** Sign-in in the browser of the user, which comes back to a one-shot server on this computer. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export const SIGN_IN_PROVIDERS = ["google", "github"] as const;
export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];
export interface BrowserSignIn { code: string; verifier: string }

const TIMEOUT_MS = 5 * 60_000;
const CALLBACK = "/auth/callback";
const base64Url = (bytes: Buffer) => bytes.toString("base64url");

const page = (text: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Lyceum</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#09090b;color:#fafafa}</style></head>
<body><p>${text}</p></body></html>`;

/** `done` and `failed`: what the page left open in the browser says. */
export async function signInWithBrowser(
  request: { serverUrl: string; provider: SignInProvider; done: string; failed: string },
  openBrowser: (url: string) => Promise<void> | void,
  signal?: AbortSignal,
): Promise<BrowserSignIn> {
  const base = new URL(request.serverUrl);
  if (base.protocol !== "https:" && base.hostname !== "127.0.0.1" && base.hostname !== "localhost") throw new Error("invalid-server");
  const verifier = base64Url(crypto.randomBytes(48));
  // The server gives back the address it was sent to, so this says the answer is to this request.
  const ticket = base64Url(crypto.randomBytes(16));
  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let timeout: NodeJS.Timeout | undefined;
  try {
    const code = await new Promise<string>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
      signal?.addEventListener("abort", () => reject(new Error("canceled")), { once: true });
      if (signal?.aborted) reject(new Error("canceled"));
      server.on("request", (incoming, response) => {
        const url = new URL(incoming.url || "/", origin);
        if (url.pathname !== CALLBACK || url.searchParams.get("ticket") !== ticket) {
          response.writeHead(404).end();
          return;
        }
        const answer = url.searchParams.get("code");
        response.writeHead(answer ? 200 : 400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        response.end(page(escapeHtml(answer ? request.done : request.failed)));
        if (answer) resolve(answer);
        else reject(new Error(url.searchParams.get("error") === "access_denied" ? "canceled" : url.searchParams.get("error_description") || "refused"));
      });
      const address = new URL("/auth/v1/authorize", base);
      address.search = new URLSearchParams({
        provider: request.provider,
        redirect_to: `${origin}${CALLBACK}?ticket=${ticket}`,
        code_challenge: base64Url(crypto.createHash("sha256").update(verifier).digest()),
        code_challenge_method: "s256",
      }).toString();
      void Promise.resolve(openBrowser(address.toString())).catch(reject);
    });
    return { code, verifier };
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
