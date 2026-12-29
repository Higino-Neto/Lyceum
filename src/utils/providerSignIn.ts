import { translate } from "../i18n";
import { getSupabaseConfig, supabase } from "../lib/supabase";
import { ensureUserProfile } from "./auth";

export const SIGN_IN_PROVIDERS = ["google", "github"] as const;
export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];

/** The ones the server accepts now, so a button never leads to an error page. */
export async function listSignInProviders(): Promise<SignInProvider[]> {
  const config = getSupabaseConfig();
  if (!config || typeof window.api?.signInWithBrowser !== "function") return [];
  try {
    const answer = await fetch(new URL("/auth/v1/settings", config.url), { headers: { apikey: config.anonKey } });
    const { external = {} } = await answer.json() as { external?: Record<string, boolean> };
    return SIGN_IN_PROVIDERS.filter((provider) => external[provider] === true);
  } catch {
    return [];
  }
}

/** False when the user gave up. */
export async function signInWithProvider(provider: SignInProvider): Promise<boolean> {
  const config = getSupabaseConfig();
  if (!config) throw new Error(translate("auth:signIn.error"));
  const answer = await window.api.signInWithBrowser({
    provider, serverUrl: config.url, done: translate("auth:providers.done"), failed: translate("auth:providers.failed"),
  });
  if (answer.success === false) {
    if (answer.error === "canceled") return false;
    throw new Error(answer.error === "timeout" ? translate("auth:providers.failed") : answer.error);
  }
  const response = await fetch(new URL("/auth/v1/token?grant_type=pkce", config.url), {
    method: "POST",
    headers: { apikey: config.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ auth_code: answer.code, code_verifier: answer.verifier }),
  });
  const tokens = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; msg?: string };
  if (!response.ok || !tokens.access_token || !tokens.refresh_token) throw new Error(tokens.msg || translate("auth:signIn.error"));
  const { data, error } = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
  if (error) throw error;
  await ensureUserProfile(data.user?.id, data.user?.email);
  return true;
}
