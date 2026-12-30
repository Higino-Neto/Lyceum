import { leaveAccountDevices } from "../features/devices/account/useAccountDevices";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { isAuthRetryableFetchError, type Session, type User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { consumeAuthRedirectSession } from "../utils/auth";
import { translate } from "../i18n";

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  isLoggedIn: boolean | null;
  isLoading: boolean;
  authErrorMessage: string | null;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * The user of the session Supabase saved on this device (desktop keeps it in
 * localStorage). Used to open the app right away, and to keep it usable
 * offline: the library and vocabulary are local, so a missing connection
 * must not log anyone out. Only a session the server rejects does that.
 */
function readStoredUser(): User | null {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!/^sb-.+-auth-token$/.test(key)) continue;
      const stored = JSON.parse(localStorage.getItem(key) ?? "null") as
        | { user?: User; refresh_token?: string; currentSession?: { user?: User; refresh_token?: string } }
        | null;
      const session = stored?.currentSession ?? stored;
      if (session?.user?.id && session.refresh_token) return session.user;
    }
  } catch {
    // No readable saved session: fall back to asking Supabase.
  }
  return null;
}

function isOffline(error: unknown): boolean {
  return isAuthRetryableFetchError(error) || (typeof navigator !== "undefined" && navigator.onLine === false);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [storedUser] = useState<User | null>(readStoredUser);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(storedUser);
  // With a saved session the app opens immediately; Supabase confirms (or
  // renews) it in the background, which offline can take half a minute.
  const [isLoading, setIsLoading] = useState(!storedUser);
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);

  const applySession = useCallback((nextSession: Session | null) => {
    setSession(nextSession);
    setUser(nextSession?.user ?? null);
  }, []);

  const refreshSession = useCallback(async () => {
    setIsLoading(true);
    try {
      const {
        data: { session: nextSession },
      } = await supabase.auth.getSession();
      setAuthErrorMessage(null);
      applySession(nextSession);
    } finally {
      setIsLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    let isMounted = true;
    let bootstrapped = false;

    async function restoreSessionFromRedirect() {
      try {
        const recoveredSession = await consumeAuthRedirectSession();
        const {
          data: { session: currentSession },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (!isMounted) return;
        setAuthErrorMessage(null);
        const restored = recoveredSession ?? currentSession;
        // Offline: keep the saved user instead of logging out; the token is
        // renewed automatically once the connection is back.
        if (!restored && storedUser && isOffline(sessionError)) return;
        applySession(restored);
      } catch (error) {
        console.error("Error restoring auth session:", error);

        if (!isMounted) return;
        if (storedUser && isOffline(error)) return;
        setAuthErrorMessage(
          error instanceof Error ? error.message : translate("auth:errors.sessionRestoreFailed"),
        );
        applySession(null);
      } finally {
        bootstrapped = true;
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    void restoreSessionFromRedirect();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (_event === "INITIAL_SESSION" && bootstrapped) {
        return;
      }
      // A missing session that is not an explicit sign-out (e.g. the token
      // could not be renewed offline) must not drop a saved user.
      if (!nextSession && _event !== "SIGNED_OUT" && storedUser) {
        setIsLoading(false);
        return;
      }

      if (nextSession || _event !== "INITIAL_SESSION") {
        setAuthErrorMessage(null);
      }
      applySession(nextSession);
      setIsLoading(false);
    });

    const unsubscribeAuthDeepLink = window.api?.onAuthDeepLink?.(() => {
      setIsLoading(true);
      void restoreSessionFromRedirect();
    });

    return () => {
      isMounted = false;
      unsubscribeAuthDeepLink?.();
      subscription.unsubscribe();
    };
  }, [applySession, storedUser]);

  const handleSignOut = useCallback(async () => {
    await leaveAccountDevices(user?.id);
    // Only this computer: the phone stays in the account. It also works without a connection.
    await supabase.auth.signOut({ scope: "local" });
    applySession(null);
  }, [applySession, user?.id]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      isLoggedIn: isLoading ? null : Boolean(user),
      isLoading,
      authErrorMessage,
      refreshSession,
      signOut: handleSignOut,
    }),
    [authErrorMessage, handleSignOut, isLoading, refreshSession, session, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}

/** Like useAuth, but returns null outside AuthProvider (isolated component tests). */
export function useOptionalAuth() {
  return useContext(AuthContext);
}
