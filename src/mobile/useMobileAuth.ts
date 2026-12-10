import { useCallback, useEffect, useState } from "react";
import { translate } from "../i18n";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { getSupabaseConfig, supabase as sharedSupabase } from "../lib/supabase";
import { sendPasswordResetEmail } from "./passwordReset";
import { getAuthErrorMessage, getCurrentSession, hasSupabaseConfig, subscribeAuth, validateSession } from "../lib/supabaseAuth";

function isNetworkError(error: unknown) {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error ?? "");
  return /fetch|network|timeout|offline|load failed/i.test(message) || (typeof navigator !== "undefined" && navigator.onLine === false);
}

/** The shared client, or null when this build has no usable Supabase configuration. */
const accountClient = () => (hasSupabaseConfig() ? sharedSupabase : null);
import { createUserProfile } from "../api/database";
export function useMobileAuth() {
  const queryClient = useQueryClient();
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const invalidateAccountQueries = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["mobile-readings"] });
    void queryClient.invalidateQueries({ queryKey: ["mobile-reading-stats"] });
    void queryClient.invalidateQueries({ queryKey: ["mobile-ranking"] });
    void queryClient.invalidateQueries({ queryKey: ["mobile-friends"] });
    void queryClient.invalidateQueries({ queryKey: ["mobile-friend-requests"] });
    void queryClient.invalidateQueries({ queryKey: ["mobile-user-profile"] });
  }, [queryClient]);

  useEffect(() => {
    let cancelled = false;
    // The session stored on the phone opens the app at once; the server check
    // runs behind it (it used to hold the whole app on a network round trip).
    getCurrentSession()
      .then((session) => { if (!cancelled) setSessionEmail(session?.user?.email ?? null); })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setAuthReady(true);
      });
    validateSession()
      .then((session) => {
        if (!cancelled) setSessionEmail(session?.user?.email ?? null);
      })
      .catch((error) => {
        if (cancelled) return;
        // Offline: keep the stored session. Rejected by the server: sign out.
        if (isNetworkError(error)) return;
        setSessionEmail(null);
        setAuthError(getAuthErrorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setAuthReady(true);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    return subscribeAuth((_event, session) => {
      setSessionEmail(session?.user?.email ?? null);
      setAuthReady(true);
      setAuthError(null);
      invalidateAccountQueries();
    });
  }, [invalidateAccountQueries]);

  const signIn = async (mode: "signin" | "signup") => {
    const supabase = accountClient();
    if (!supabase) {
      toast.error(translate("mobile:auth.notConfiguredBuild"));
      return;
    }

    const email = authEmail.trim();
    if (!/^\S+@\S+\.\S+$/.test(email) || !authPassword) {
      toast.error(translate("mobile:auth.enterEmailAndPassword"));
      return;
    }
    if (mode === "signup" && authPassword.length < 8) {
      toast.error(translate("mobile:auth.passwordTooShort"));
      return;
    }

    setAuthBusy(true);
    setAuthError(null);

    try {
      const result = mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password: authPassword })
        : await supabase.auth.signUp({
            email,
            password: authPassword,
            options: {
              data: {
                name: email.split("@")[0],
                full_name: email.split("@")[0],
              },
            },
          });

      if (result.error) throw result.error;

      if (result.data.session?.user?.id) {
        await createUserProfile(result.data.user.id, result.data.user.email || email).catch((error) => {
          console.warn("[mobile-auth] profile bootstrap failed", error);
          toast(translate("mobile:auth.socialProfilePending"));
        });
      }

      if (!result.data.session) {
        setSessionEmail(null);
        setAuthPassword("");
        toast.success(translate("mobile:auth.accountCreatedConfirmEmail"));
        return;
      }

      setSessionEmail(result.data.session.user.email ?? email);
      setAuthPassword("");
      invalidateAccountQueries();
      toast.success(mode === "signin" ? translate("mobile:auth.sessionStarted") : translate("mobile:auth.accountCreated"));
    } catch (error) {
      const message = getAuthErrorMessage(error);
      setAuthError(message);
      toast.error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    setAuthBusy(true);
    try {
      const { error } = await accountClient()?.auth.signOut() || { error: null };
      if (error) throw error;
      setSessionEmail(null);
      setAuthPassword("");
      queryClient.clear();
    } catch (error) {
      const message = getAuthErrorMessage(error);
      setAuthError(message);
      toast.error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  const requestPasswordReset = async () => {
    const supabase = accountClient();
    const email = authEmail.trim();
    if (!supabase || !/^\S+@\S+\.\S+$/.test(email)) {
      toast.error(translate("mobile:auth.accountEmailRequired"));
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const config = getSupabaseConfig();
      if (!config) throw new Error("Supabase is not configured");
      await sendPasswordResetEmail(email, config);
      toast.success(translate("mobile:auth.recoverySent"));
    } catch (error) {
      const message = getAuthErrorMessage(error);
      setAuthError(message);
      toast.error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  return { sessionEmail, authReady, authBusy, authError, authEmail, setAuthEmail, authPassword, setAuthPassword, signIn, signOut, requestPasswordReset };
}
