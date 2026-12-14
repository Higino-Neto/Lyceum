import { useCallback, useEffect, useRef, useState } from "react";
import { translate } from "../i18n";
import toast from "react-hot-toast";
import { friendlyMessage } from "./toastGuard";
import { checkNativeApkUpdate, installNativeApkUpdate, openInstallPermissionSettings, type NativeApkUpdateState } from "./nativeApkUpdater";

const RETRY_DELAYS_MS = [30_000, 120_000, 600_000];
const INITIAL_NATIVE_APK_UPDATE_STATE: NativeApkUpdateState = { status: "idle" };
export function useMobileUpdater() {
  const [nativeApkUpdate, setNativeApkUpdate] = useState<NativeApkUpdateState>(INITIAL_NATIVE_APK_UPDATE_STATE);
  const [nativeApkUpdateBusy, setNativeApkUpdateBusy] = useState(false);

  const retryRef = useRef<{ attempt: number; timer: number | null }>({ attempt: 0, timer: null });

  const refreshNativeApkUpdate = useCallback(async (silent = false): Promise<NativeApkUpdateState> => {
    setNativeApkUpdate((current) => ({ ...current, status: "checking", error: undefined }));
    const raw = await checkNativeApkUpdate();
    // Never show a bare "Failed to fetch" (first launch, flaky network).
    const result = raw.status === "error" && raw.error
      ? { ...raw, error: String(friendlyMessage(raw.error)) }
      : raw;
    const retry = retryRef.current;
    if (retry.timer) window.clearTimeout(retry.timer);
    retry.timer = null;
    if (result.status === "error" && result.retryable) {
      // Temporary failure (offline, DNS, GitHub rate limit): keep the last
      // known state on screen and try again quietly with a growing delay.
      const delay = RETRY_DELAYS_MS[Math.min(retry.attempt, RETRY_DELAYS_MS.length - 1)];
      retry.attempt += 1;
      retry.timer = window.setTimeout(() => { void refreshNativeApkUpdate(true); }, delay);
      setNativeApkUpdate((current) => ({ ...current, status: current.manifest ? (current.status === "checking" ? "idle" : current.status) : "idle", error: silent ? undefined : result.error, retryable: true }));
      if (!silent) toast(result.error || translate("mobile:updater.checkFailed"), { id: "mobile-updater" });
      return result;
    }
    retry.attempt = 0;
    setNativeApkUpdate(result);

    if (!silent) {
      if (result.status === "available") {
        toast.success(translate("mobile:updater.available"));
      } else if (result.status === "not-available") {
        toast.success(translate("mobile:updater.notAvailable"));
      } else if (result.status === "not-published") {
        toast(result.error || translate("mobile:updater.notPublished"));
      } else if (result.status === "error") {
        toast.error(result.error || translate("mobile:updater.checkFailed"), { id: "mobile-updater" });
      }
    }

    return result;
  }, []);

  const installNativeUpdate = useCallback(async () => {
    const manifest = nativeApkUpdate.manifest;
    if (!manifest) {
      toast.error(translate("mobile:updater.idle"));
      return;
    }

    setNativeApkUpdateBusy(true);
    setNativeApkUpdate((current) => ({
      ...current,
      status: "downloading",
      progress: { loaded: 0, total: manifest.sizeBytes || 0, percent: 0 },
      error: undefined,
    }));

    const result = await installNativeApkUpdate(manifest, (progress) => {
      setNativeApkUpdate((current) => ({
        ...current,
        status: "downloading",
        progress,
      }));
    });

    setNativeApkUpdate((current) => ({ ...current, ...result }));
    setNativeApkUpdateBusy(false);

    if (result.status === "permission-required") {
      toast(translate("mobile:updater.permissionRequired"));
    } else if (result.status === "installing") {
      toast.success(translate("mobile:updater.confirmInstall"));
    } else if (result.status === "error") {
      toast.error(result.error || translate("mobile:updater.installFailed"));
    }
  }, [nativeApkUpdate.manifest]);

  const openNativeInstallSettings = useCallback(async () => {
    try {
      await openInstallPermissionSettings();
      toast(translate("mobile:updater.permissionHint"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate("mobile:updater.openSettingsFailed"));
    }
  }, []);

  useEffect(() => {
    // First check a few seconds after start so it never competes with opening the app.
    const timer = window.setTimeout(() => { void refreshNativeApkUpdate(true); }, 6000);
    const onOnline = () => { if (retryRef.current.attempt > 0) void refreshNativeApkUpdate(true); };
    window.addEventListener("online", onOnline);
    const retry = retryRef.current;
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      if (retry.timer) window.clearTimeout(retry.timer);
    };
  }, [refreshNativeApkUpdate]);

  return { nativeApkUpdate, nativeApkUpdateBusy, refreshNativeApkUpdate, installNativeUpdate, openNativeInstallSettings };
}
