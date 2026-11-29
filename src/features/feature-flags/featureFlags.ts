import { useEffect, useState } from "react";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { isSupabaseConfigured, supabase } from "../../lib/supabase";

/**
 * Remote feature flags (Supabase `feature_flags`, migration 020). A flag is on
 * when released to everyone or when the signed-in account is on its allow
 * list. Signed out, or before the first answer, every flag is off.
 */
export type FeatureFlag = "google_drive" | "kindle_email";

const CACHE_PREFIX = "lyceum_featureFlags:";
const memory = new Map<string, Set<FeatureFlag>>();
const pending = new Map<string, Promise<Set<FeatureFlag>>>();
const listeners = new Set<() => void>();

function readCache(userId: string): Set<FeatureFlag> | null {
  const cached = memory.get(userId);
  if (cached) return cached;
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + userId);
    if (!raw) return null;
    const value = new Set(JSON.parse(raw) as FeatureFlag[]);
    memory.set(userId, value);
    return value;
  } catch {
    return null;
  }
}

function writeCache(userId: string, flags: Set<FeatureFlag>) {
  memory.set(userId, flags);
  try {
    window.localStorage.setItem(CACHE_PREFIX + userId, JSON.stringify([...flags]));
  } catch {
    // Storage unavailable: the in-memory copy still serves this session.
  }
  listeners.forEach((listener) => listener());
}

/** Fetches once per user and session; offline, the last known answer (cached) stays in effect. */
export function loadFeatureFlags(userId: string): Promise<Set<FeatureFlag>> {
  const inFlight = pending.get(userId);
  if (inFlight) return inFlight;
  const request = (async () => {
    const { data, error } = await supabase.rpc("get_enabled_features");
    if (error || !Array.isArray(data)) {
      pending.delete(userId); // retry on the next mount
      return readCache(userId) ?? new Set<FeatureFlag>();
    }
    const flags = new Set((data as unknown[]).filter((key): key is FeatureFlag => typeof key === "string") as FeatureFlag[]);
    writeCache(userId, flags);
    return flags;
  })();
  pending.set(userId, request);
  return request;
}

export function useFeatureFlag(flag: FeatureFlag): boolean {
  const userId = useOptionalAuth()?.user?.id ?? null;
  const [, rerender] = useState(0);

  useEffect(() => {
    const listener = () => rerender((value) => value + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (userId && isSupabaseConfigured) void loadFeatureFlags(userId);
  }, [userId]);

  return Boolean(userId && readCache(userId)?.has(flag));
}
