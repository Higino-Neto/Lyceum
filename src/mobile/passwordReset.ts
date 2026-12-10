/** Public page that completes a password reset (served from the docs/ site). */
export const PASSWORD_RESET_PAGE = "https://higino-neto.github.io/Lyceum/reset-password/";

/**
 * Where the e-mailed reset link lands. The page needs the project URL and the
 * public anon key to set the new password, so they travel in the query string
 * instead of being committed to the site.
 */
export function passwordResetRedirect(config: { url: string; anonKey: string }, page = PASSWORD_RESET_PAGE) {
  const target = new URL(page);
  target.searchParams.set("u", config.url.replace(/\/$/, ""));
  target.searchParams.set("k", config.anonKey);
  return target.toString();
}

/**
 * Sends the reset e-mail without PKCE: a PKCE link carries a one-time code
 * that only this device could exchange, so a browser page could not finish
 * the reset. Without a code challenge the link carries the recovery session
 * in the URL fragment, which the reset page uses once.
 */
export async function sendPasswordResetEmail(email: string, config: { url: string; anonKey: string }, fetcher: typeof fetch = fetch) {
  const endpoint = `${config.url.replace(/\/$/, "")}/auth/v1/recover?redirect_to=${encodeURIComponent(passwordResetRedirect(config))}`;
  const response = await fetcher(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` },
    body: JSON.stringify({ email }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { msg?: string; error_description?: string; message?: string };
    throw new Error(body.msg || body.error_description || body.message || `HTTP ${response.status}`);
  }
}
